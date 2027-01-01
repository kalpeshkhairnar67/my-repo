package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.LeaveApplicationRequest;
import com.sargsoftech.sargcrm.dto.LeaveBalanceResponse;
import com.sargsoftech.sargcrm.dto.LeaveDecisionRequest;
import com.sargsoftech.sargcrm.dto.LeaveRequestResponse;
import com.sargsoftech.sargcrm.entity.LeaveAttachment;
import com.sargsoftech.sargcrm.entity.LeaveBalance;
import com.sargsoftech.sargcrm.entity.LeavePolicy;
import com.sargsoftech.sargcrm.entity.LeaveRequest;
import com.sargsoftech.sargcrm.entity.LeaveStatus;
import com.sargsoftech.sargcrm.entity.LeaveType;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.LeaveAttachmentRepository;
import com.sargsoftech.sargcrm.repository.LeaveBalanceRepository;
import com.sargsoftech.sargcrm.repository.LeaveRequestRepository;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;

@Service
public class LeaveService {

    private static final Logger logger = LoggerFactory.getLogger(LeaveService.class);
    private static final Set<LeaveStatus> ACTIVE_STATUSES = EnumSet.of(LeaveStatus.PENDING, LeaveStatus.APPROVED);

    private final LeaveRequestRepository requests;
    private final LeaveBalanceRepository balances;
    private final LeaveAttachmentRepository attachments;
    private final UserAccountRepository users;
    private final LeavePolicyService policies;
    private final OfficeCalendarService calendar;
    private final PrivateFileStorageService fileStorage;
    private final AuditService auditService;
    private final CommunicationService communication;
    private final Clock clock;

    public LeaveService(
            LeaveRequestRepository requests,
            LeaveBalanceRepository balances,
            LeaveAttachmentRepository attachments,
            UserAccountRepository users,
            LeavePolicyService policies,
            OfficeCalendarService calendar,
            PrivateFileStorageService fileStorage,
            AuditService auditService,
            CommunicationService communication,
            Clock clock
    ) {
        this.requests = requests;
        this.balances = balances;
        this.attachments = attachments;
        this.users = users;
        this.policies = policies;
        this.calendar = calendar;
        this.fileStorage = fileStorage;
        this.auditService = auditService;
        this.communication = communication;
        this.clock = clock;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LeaveRequestResponse apply(
            LeaveApplicationRequest request,
            MultipartFile medicalCertificate,
            UserPrincipal principal
    ) {
        UserAccount applicant = users.findByIdForUpdate(principal.id())
                .filter(UserAccount::isActive)
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Authentication required"));
        LocalDate today = LocalDate.now(clock.withZone(ZoneId.of("Asia/Kolkata")));
        if (request.endDate().isBefore(request.startDate())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Leave end date must be on or after the start date");
        }
        if (java.time.temporal.ChronoUnit.DAYS.between(request.startDate(), request.endDate()) > 366) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "A leave request cannot exceed one year");
        }
        if (request.leaveType() == LeaveType.PAID && !request.startDate().isAfter(today)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Paid leave must start on a future date");
        }
        if (request.leaveType() == LeaveType.SICK && request.startDate().isBefore(today)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Sick leave can start today or on a future date");
        }

        int requestedDays = calendar.countWorkingDays(request.startDate(), request.endDate());
        if (requestedDays == 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "The selected dates contain no working days");
        }
        LeavePolicy policy = policies.getPolicy();
        boolean certificateRequired = request.leaveType() == LeaveType.SICK
                && requestedDays > policy.getSickCertificateAfterDays();
        if (certificateRequired && (medicalCertificate == null || medicalCertificate.isEmpty())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "A medical certificate is required for this sick-leave request");
        }
        if (medicalCertificate != null && !medicalCertificate.isEmpty() && request.leaveType() != LeaveType.SICK) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Medical certificates can only be attached to sick leave");
        }

        List<LeaveRequest> existing = requests.findAllByApplicant_IdOrderByCreatedAtDesc(applicant.getId());
        boolean overlaps = existing.stream()
                .filter(item -> ACTIVE_STATUSES.contains(item.getStatus()))
                .anyMatch(item -> !request.startDate().isAfter(item.getEndDate())
                        && !request.endDate().isBefore(item.getStartDate()));
        if (overlaps) {
            throw new ApiException(HttpStatus.CONFLICT, "Leave dates overlap an existing pending or approved request");
        }

        List<YearAllocation> allocations = allocations(request.startDate(), request.endDate(), request.leaveType());
        for (YearAllocation allocation : allocations) {
            LeaveBalance balance = ensureBalanceLocked(
                    applicant, allocation.year(), request.leaveType(), entitlement(policy, request.leaveType()));
            int pendingDays = pendingDays(existing, request.leaveType(), allocation.year());
            if (balance.getUsedDays() + pendingDays + allocation.days() > balance.getEntitledDays()) {
                throw new ApiException(HttpStatus.CONFLICT, "The request exceeds the available leave balance for " + allocation.year());
            }
        }

        LeaveRequest saved = requests.saveAndFlush(LeaveRequest.create(
                applicant,
                request.leaveType(),
                request.startDate(),
                request.endDate(),
                requestedDays,
                request.reason().trim()
        ));
        if (medicalCertificate != null && !medicalCertificate.isEmpty()) {
            PrivateFileStorageService.StoredFile stored = fileStorage.store(medicalCertificate);
            registerRollbackCleanup(stored.storedFilename());
            attachments.save(LeaveAttachment.create(
                    saved,
                    applicant,
                    stored.storedFilename(),
                    stored.originalFilename(),
                    stored.contentType(),
                    stored.fileSize()
            ));
        }
        auditService.record(applicant.getId(), "LEAVE_REQUEST_CREATED", "leave_request", saved.getId());
        List<UserRole> approverRoles = switch (applicant.getRole()) {
            case HR -> List.of(UserRole.ADMIN);
            case EMPLOYEE, PROJECT_MANAGER, TEAM_LEADER -> List.of(UserRole.HR);
            case ADMIN -> List.of();
        };
        if (!approverRoles.isEmpty()) {
            users.findAllByRoleInAndActiveTrue(approverRoles).stream()
                    .filter(approver -> !approver.getId().equals(applicant.getId()))
                    .forEach(approver -> communication.notifyUser(
                            approver.getId(),
                            "LEAVE",
                            "New leave request",
                            applicant.getDisplayName() + " submitted a leave request.",
                            "/leave?approvals=pending"
                    ));
        }
        return toResponse(saved);
    }

    @Transactional
    public List<LeaveBalanceResponse> balances(UserPrincipal actor, String userId, int year) {
        if (year < 2000 || year > 2200) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Leave year must be between 2000 and 2200");
        }
        String targetId = userId == null || userId.isBlank() ? actor.id() : userId;
        if (!targetId.equals(actor.id()) && !isPeopleAdmin(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You may only view your own leave balances");
        }
        UserAccount user = users.findByIdForUpdate(targetId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        LeavePolicy policy = policies.getPolicy();
        List<LeaveRequest> userRequests = requests.findAllByApplicant_IdOrderByCreatedAtDesc(user.getId());
        List<LeaveBalanceResponse> result = new ArrayList<>();
        for (LeaveType type : LeaveType.values()) {
            LeaveBalance balance = ensureBalanceLocked(user, year, type, entitlement(policy, type));
            int pending = pendingDays(userRequests, type, year);
            result.add(new LeaveBalanceResponse(
                    year,
                    type,
                    balance.getEntitledDays(),
                    balance.getUsedDays(),
                    pending,
                    Math.max(0, balance.getEntitledDays() - balance.getUsedDays() - pending)
            ));
        }
        return result;
    }

    @Transactional(readOnly = true)
    public List<LeaveRequestResponse> list(UserPrincipal actor) {
        List<LeaveRequest> result = requests.findAllByOrderByCreatedAtDesc().stream()
                .filter(request -> canView(actor, request))
                .toList();
        return result.stream().map(this::toResponse).toList();
    }

    @Transactional(readOnly = true)
    public long pendingApprovalCount(UserPrincipal actor) {
        List<UserRole> approvableRoles;
        if (actor.role().equals(UserRole.ADMIN.name())) {
            approvableRoles = List.of(UserRole.HR);
        } else if (actor.role().equals(UserRole.HR.name())) {
            approvableRoles = List.of(UserRole.EMPLOYEE, UserRole.TEAM_LEADER, UserRole.PROJECT_MANAGER);
        } else {
            return 0;
        }
        return requests.countByStatusAndApplicantRolesNotActor(
                LeaveStatus.PENDING, approvableRoles, actor.id());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LeaveRequestResponse decide(String requestId, LeaveDecisionRequest decision, UserPrincipal actor) {
        if (decision.status() == LeaveStatus.PENDING) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "A leave decision must be approved or rejected");
        }
        LeaveRequest request = requests.findByIdForUpdate(requestId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Leave request not found"));
        if (request.getStatus() != LeaveStatus.PENDING) {
            throw new ApiException(HttpStatus.CONFLICT, "This leave request has already been decided");
        }
        if (request.getApplicant().getId().equals(actor.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You cannot decide your own leave request");
        }
        if (!canApprove(actor, request.getApplicant().getRole())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You are not authorised to decide this leave request");
        }

        if (decision.status() == LeaveStatus.APPROVED) {
            LeavePolicy policy = policies.getPolicy();
            List<LeaveRequest> otherRequests = requests
                    .findAllByApplicant_IdOrderByCreatedAtDesc(request.getApplicant().getId());
            for (YearAllocation allocation : allocations(
                    request.getStartDate(), request.getEndDate(), request.getLeaveType())) {
                LeaveBalance balance = ensureBalanceLocked(
                        request.getApplicant(),
                        allocation.year(),
                        request.getLeaveType(),
                        entitlement(policy, request.getLeaveType())
                );
                int otherPending = otherRequests.stream()
                        .filter(item -> !item.getId().equals(request.getId()))
                        .filter(item -> item.getStatus() == LeaveStatus.PENDING && item.getLeaveType() == request.getLeaveType())
                        .mapToInt(item -> daysInYear(item, allocation.year()))
                        .sum();
                if (balance.getUsedDays() + otherPending + allocation.days() > balance.getEntitledDays()) {
                    throw new ApiException(HttpStatus.CONFLICT, "Approval would exceed the available leave balance for " + allocation.year());
                }
                balance.useDays(allocation.days());
                balances.save(balance);
            }
        }

        UserAccount approver = users.findById(actor.id())
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Authentication required"));
        String note = decision.note() == null || decision.note().isBlank() ? null : decision.note().trim();
        request.decide(decision.status(), approver, clock.instant(), note);
        requests.save(request);
        auditService.record(actor.id(), "LEAVE_REQUEST_" + decision.status().name(), "leave_request", request.getId());
        communication.notifyUser(
                request.getApplicant().getId(),
                "LEAVE",
                decision.status() == LeaveStatus.APPROVED ? "Leave approved" : "Leave rejected",
                note == null ? "Your leave request was " + decision.status().name().toLowerCase() : note,
                "/leave"
        );
        return toResponse(request);
    }

    @Transactional(readOnly = true)
    public AttachmentDownload downloadAttachment(String attachmentId, UserPrincipal actor) {
        LeaveAttachment attachment = attachments.findById(attachmentId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Leave attachment not found"));
        if (!canView(actor, attachment.getRequest())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You are not authorised to download this attachment");
        }
        return new AttachmentDownload(
                fileStorage.read(attachment.getStoredFilename()),
                attachment.getOriginalFilename(),
                attachment.getContentType()
        );
    }

    private LeaveBalance ensureBalanceLocked(UserAccount user, int year, LeaveType type, int entitledDays) {
        LeaveBalance balance = balances.findForUpdate(user.getId(), year, type).orElse(null);
        if (balance == null) {
            balance = balances.saveAndFlush(LeaveBalance.create(user, year, type, entitledDays));
        }
        if (balance.getEntitledDays() != entitledDays) {
            balance.updateEntitlement(entitledDays);
            balances.save(balance);
        }
        return balance;
    }

    private List<YearAllocation> allocations(LocalDate start, LocalDate end, LeaveType type) {
        List<YearAllocation> result = new ArrayList<>();
        for (int year = start.getYear(); year <= end.getYear(); year++) {
            LocalDate yearStart = LocalDate.of(year, 1, 1);
            LocalDate yearEnd = LocalDate.of(year, 12, 31);
            LocalDate from = start.isAfter(yearStart) ? start : yearStart;
            LocalDate to = end.isBefore(yearEnd) ? end : yearEnd;
            int days = calendar.countWorkingDays(from, to);
            if (days > 0) {
                result.add(new YearAllocation(year, days));
            }
        }
        return result;
    }

    private int daysInYear(LeaveRequest request, int year) {
        LocalDate from = request.getStartDate().isAfter(LocalDate.of(year, 1, 1))
                ? request.getStartDate()
                : LocalDate.of(year, 1, 1);
        LocalDate to = request.getEndDate().isBefore(LocalDate.of(year, 12, 31))
                ? request.getEndDate()
                : LocalDate.of(year, 12, 31);
        return calendar.countWorkingDays(from, to);
    }

    private int pendingDays(List<LeaveRequest> existing, LeaveType type, int year) {
        return existing.stream()
                .filter(request -> request.getStatus() == LeaveStatus.PENDING && request.getLeaveType() == type)
                .mapToInt(request -> daysInYear(request, year))
                .sum();
    }

    private int entitlement(LeavePolicy policy, LeaveType type) {
        return type == LeaveType.PAID ? policy.getPaidDaysPerYear() : policy.getSickDaysPerYear();
    }

    private boolean canView(UserPrincipal actor, LeaveRequest request) {
        return actor.role().equals(UserRole.ADMIN.name())
                || actor.role().equals(UserRole.HR.name())
                || request.getApplicant().getId().equals(actor.id());
    }

    private boolean canApprove(UserPrincipal actor, UserRole applicantRole) {
        if (actor.role().equals(UserRole.ADMIN.name())) {
            return applicantRole == UserRole.HR;
        }
        return actor.role().equals(UserRole.HR.name())
                && (applicantRole == UserRole.EMPLOYEE
                || applicantRole == UserRole.TEAM_LEADER
                || applicantRole == UserRole.PROJECT_MANAGER);
    }

    private boolean isPeopleAdmin(UserPrincipal actor) {
        return actor.role().equals(UserRole.ADMIN.name()) || actor.role().equals(UserRole.HR.name());
    }

    private LeaveRequestResponse toResponse(LeaveRequest request) {
        LeaveAttachment attachment = attachments.findByRequest_Id(request.getId()).orElse(null);
        return new LeaveRequestResponse(
                request.getId(),
                request.getApplicant().getId(),
                request.getApplicant().getEmployeeId(),
                request.getApplicant().getDisplayName(),
                request.getApplicant().getRole(),
                request.getLeaveType(),
                request.getStartDate(),
                request.getEndDate(),
                request.getRequestedDays(),
                request.getReason(),
                request.getStatus(),
                request.getDecidedBy() == null ? null : request.getDecidedBy().getDisplayName(),
                request.getDecidedAt(),
                request.getDecisionNote(),
                attachment == null ? null : attachment.getId(),
                attachment == null ? null : attachment.getOriginalFilename(),
                request.getCreatedAt()
        );
    }

    private void registerRollbackCleanup(String storedFilename) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    try {
                        fileStorage.delete(storedFilename);
                    } catch (IOException exception) {
                        logger.error("Could not remove a medical certificate after the leave transaction rolled back");
                    }
                }
            }
        });
    }

    public record AttachmentDownload(byte[] content, String filename, String contentType) {
    }

    private record YearAllocation(int year, int days) {
    }
}
