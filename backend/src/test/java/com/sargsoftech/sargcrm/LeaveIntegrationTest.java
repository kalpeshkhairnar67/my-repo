package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.dto.LeaveApplicationRequest;
import com.sargsoftech.sargcrm.dto.LeaveDecisionRequest;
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
import com.sargsoftech.sargcrm.service.LeaveService;
import com.sargsoftech.sargcrm.service.AttendanceService;
import com.sargsoftech.sargcrm.service.DashboardService;
import com.sargsoftech.sargcrm.service.CommunicationService;
import com.sargsoftech.sargcrm.service.OfficeCalendarService;
import com.sargsoftech.sargcrm.service.PrivateFileStorageService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@Import(LeaveIntegrationTest.ClockTestConfiguration.class)
class LeaveIntegrationTest {

    private static final Instant MONDAY_0929 = Instant.parse("2025-01-06T03:59:00Z");

    @Autowired
    private LeaveService leave;

    @Autowired
    private AttendanceService attendance;

    @Autowired
    private DashboardService dashboard;

    @Autowired
    private CommunicationService communication;

    @Autowired
    private OfficeCalendarService calendar;

    @Autowired
    private UserAccountRepository users;

    @Autowired
    private LeaveRequestRepository requests;

    @Autowired
    private LeaveBalanceRepository balances;

    @Autowired
    private LeaveAttachmentRepository attachments;

    @Autowired
    private PrivateFileStorageService fileStorage;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private MutableClock clock;

    private UserAccount employee;
    private UserAccount hr;
    private UserAccount admin;
    private UserAccount otherEmployee;
    private UserPrincipal employeePrincipal;
    private UserPrincipal hrPrincipal;
    private UserPrincipal adminPrincipal;
    private UserPrincipal otherEmployeePrincipal;

    @BeforeEach
    void setUp() {
        clearLeaveData();
        clock.setInstant(MONDAY_0929);
        employee = createUser(UserRole.EMPLOYEE);
        hr = createUser(UserRole.HR);
        admin = createUser(UserRole.ADMIN);
        otherEmployee = createUser(UserRole.EMPLOYEE);
        employeePrincipal = UserPrincipal.from(employee);
        hrPrincipal = UserPrincipal.from(hr);
        adminPrincipal = UserPrincipal.from(admin);
        otherEmployeePrincipal = UserPrincipal.from(otherEmployee);
    }

    @AfterEach
    void cleanUp() {
        clearLeaveData();
        jdbcTemplate.update("DELETE FROM notifications WHERE user_id IN (?, ?, ?, ?)",
                employee.getId(), hr.getId(), admin.getId(), otherEmployee.getId());
        jdbcTemplate.update("DELETE FROM audit_logs WHERE actor_id IN (?, ?, ?, ?)",
                employee.getId(), hr.getId(), admin.getId(), otherEmployee.getId());
        jdbcTemplate.update("DELETE FROM office_calendar_days WHERE created_by IN (?, ?, ?, ?)",
                employee.getId(), hr.getId(), admin.getId(), otherEmployee.getId());
        users.deleteAllById(java.util.List.of(employee.getId(), hr.getId(), admin.getId(), otherEmployee.getId()));
    }

    @Test
    void paidLeaveReservesPendingDaysAndApprovalAtomicallyUpdatesBalance() {
        var application = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-07"),
                        java.time.LocalDate.parse("2025-01-07"),
                        "Personal day"),
                null,
                employeePrincipal
        );
        assertThat(application.status()).isEqualTo(LeaveStatus.PENDING);
        assertThat(communication.notifications(hrPrincipal))
                .anySatisfy(notification -> assertThat(notification.title()).isEqualTo("New leave request"));

        var pendingBalance = leave.balances(employeePrincipal, null, 2025).stream()
                .filter(balance -> balance.leaveType() == LeaveType.PAID)
                .findFirst()
                .orElseThrow();
        assertThat(pendingBalance.entitledDays()).isEqualTo(12);
        assertThat(pendingBalance.pendingDays()).isEqualTo(1);
        assertThat(pendingBalance.availableDays()).isEqualTo(11);

        var approved = leave.decide(
                application.id(),
                new LeaveDecisionRequest(LeaveStatus.APPROVED, "Approved"),
                hrPrincipal
        );
        assertThat(approved.status()).isEqualTo(LeaveStatus.APPROVED);
        assertThat(approved.decidedByName()).isEqualTo(hr.getDisplayName());
        var approvedBalance = leave.balances(employeePrincipal, null, 2025).stream()
                .filter(balance -> balance.leaveType() == LeaveType.PAID)
                .findFirst()
                .orElseThrow();
        assertThat(approvedBalance.usedDays()).isEqualTo(1);
        assertThat(approvedBalance.pendingDays()).isZero();
        assertThat(approvedBalance.availableDays()).isEqualTo(11);
        assertThat(communication.notifications(employeePrincipal))
                .anySatisfy(notification -> assertThat(notification.type()).isEqualTo("LEAVE"));
    }

    @Test
    void dateRulesRejectPastPaidLeaveOverlapsAndNonWorkingOnlyRanges() {
        assertThatThrownBy(() -> leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-06"),
                        java.time.LocalDate.parse("2025-01-06"),
                        "Same day paid leave"),
                null,
                employeePrincipal
        )).isInstanceOf(ApiException.class);

        var sickToday = leave.apply(
                new LeaveApplicationRequest(LeaveType.SICK,
                        java.time.LocalDate.parse("2025-01-06"),
                        java.time.LocalDate.parse("2025-01-06"),
                        "Unwell today"),
                null,
                employeePrincipal
        );
        assertThat(sickToday.requestedDays()).isEqualTo(1);

        assertThatThrownBy(() -> leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-06"),
                        java.time.LocalDate.parse("2025-01-07"),
                        "Overlapping dates"),
                null,
                employeePrincipal
        )).isInstanceOf(ApiException.class);

        assertThatThrownBy(() -> leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-12"),
                        java.time.LocalDate.parse("2025-01-12"),
                        "Weekend only"),
                null,
                otherEmployeePrincipal
        )).isInstanceOf(ApiException.class);
    }

    @Test
    void SaturdaysAreWorkingAndSundaysAreWeeklyHolidaysForLeave() {
        var saturday = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-11"),
                        java.time.LocalDate.parse("2025-01-11"),
                        "Saturday workday"),
                null,
                employeePrincipal
        );
        assertThat(saturday.requestedDays()).isEqualTo(1);

        assertThatThrownBy(() -> leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-12"),
                        java.time.LocalDate.parse("2025-01-12"),
                        "Sunday holiday"),
                null,
                otherEmployeePrincipal
        )).isInstanceOf(ApiException.class);

        var application = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-11"),
                        java.time.LocalDate.parse("2025-01-13"),
                        "Weekend and Monday leave"),
                null,
                otherEmployeePrincipal
        );
        assertThat(application.requestedDays()).isEqualTo(2);
    }

    @Test
    void sickLeaveOverTwoWorkingDaysRequiresPrivateVerifiedCertificate() {
        LeaveApplicationRequest request = new LeaveApplicationRequest(
                LeaveType.SICK,
                java.time.LocalDate.parse("2025-01-07"),
                java.time.LocalDate.parse("2025-01-09"),
                "Medical leave"
        );
        assertThatThrownBy(() -> leave.apply(request, null, employeePrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("medical certificate");

        MockMultipartFile certificate = new MockMultipartFile(
                "medicalCertificate",
                "../doctor-note.pdf",
                "application/pdf",
                "%PDF-1.4\ncertificate".getBytes(java.nio.charset.StandardCharsets.UTF_8)
        );
        var application = leave.apply(request, certificate, employeePrincipal);
        assertThat(application.attachmentName()).isEqualTo("doctor-note.pdf");
        assertThat(application.attachmentId()).isNotBlank();
        var downloaded = leave.downloadAttachment(application.attachmentId(), employeePrincipal);
        assertThat(downloaded.content()).startsWith("%PDF-1.4".getBytes(java.nio.charset.StandardCharsets.UTF_8));

        assertThatThrownBy(() -> leave.downloadAttachment(application.attachmentId(), otherEmployeePrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("not authorised");
        assertThat(leave.downloadAttachment(application.attachmentId(), hrPrincipal).filename())
                .isEqualTo("doctor-note.pdf");
    }

    @Test
    void pendingRequestsReserveAnnualAllowanceAndCrossYearDaysSplitByYear() {
        var fullYear = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-07"),
                        java.time.LocalDate.parse("2025-01-20"),
                        "Planned time off"),
                null,
                employeePrincipal
        );
        assertThat(fullYear.requestedDays()).isEqualTo(12);
        assertThatThrownBy(() -> leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-21"),
                        java.time.LocalDate.parse("2025-01-21"),
                        "Over the annual allowance"),
                null,
                employeePrincipal
        )).isInstanceOf(ApiException.class);

        requests.deleteById(fullYear.id());
        balances.deleteAll();
        var crossYear = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-12-29"),
                        java.time.LocalDate.parse("2026-01-02"),
                        "Year-end leave"),
                null,
                employeePrincipal
        );
        assertThat(crossYear.requestedDays()).isEqualTo(5);
        assertThat(leave.balances(employeePrincipal, null, 2025).stream()
                .filter(balance -> balance.leaveType() == LeaveType.PAID)
                .findFirst().orElseThrow().pendingDays()).isEqualTo(3);
        assertThat(leave.balances(employeePrincipal, null, 2026).stream()
                .filter(balance -> balance.leaveType() == LeaveType.PAID)
                .findFirst().orElseThrow().pendingDays()).isEqualTo(2);
    }

    @Test
    void approvalMatrixDisallowsSelfApprovalAndAdminApprovesHrOnly() {
        var employeeRequest = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-07"),
                        java.time.LocalDate.parse("2025-01-07"),
                        "Personal leave"),
                null,
                employeePrincipal
        );
        assertThatThrownBy(() -> leave.decide(
                employeeRequest.id(),
                new LeaveDecisionRequest(LeaveStatus.APPROVED, null),
                employeePrincipal
        )).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> leave.decide(
                employeeRequest.id(),
                new LeaveDecisionRequest(LeaveStatus.APPROVED, null),
                adminPrincipal
        )).isInstanceOf(ApiException.class);
        leave.decide(employeeRequest.id(), new LeaveDecisionRequest(LeaveStatus.REJECTED, "Not approved"), hrPrincipal);

        var hrRequest = leave.apply(
                new LeaveApplicationRequest(LeaveType.PAID,
                        java.time.LocalDate.parse("2025-01-08"),
                        java.time.LocalDate.parse("2025-01-08"),
                        "HR personal leave"),
                null,
                UserPrincipal.from(hr)
        );
        assertThatThrownBy(() -> leave.decide(
                hrRequest.id(),
                new LeaveDecisionRequest(LeaveStatus.APPROVED, null),
                hrPrincipal
        )).isInstanceOf(ApiException.class);
        assertThat(leave.decide(
                hrRequest.id(),
                new LeaveDecisionRequest(LeaveStatus.APPROVED, null),
                adminPrincipal
        ).status()).isEqualTo(LeaveStatus.APPROVED);
    }

    @Test
    void dashboardCountsEveryPendingApprovalAcrossYearsForTheRightApprover() {
        leave.apply(new LeaveApplicationRequest(LeaveType.PAID,
                java.time.LocalDate.parse("2025-01-07"), java.time.LocalDate.parse("2025-01-07"),
                "Current year"), null, employeePrincipal);
        leave.apply(new LeaveApplicationRequest(LeaveType.PAID,
                java.time.LocalDate.parse("2026-01-07"), java.time.LocalDate.parse("2026-01-07"),
                "Next year"), null, otherEmployeePrincipal);
        leave.apply(new LeaveApplicationRequest(LeaveType.PAID,
                java.time.LocalDate.parse("2025-01-08"), java.time.LocalDate.parse("2025-01-08"),
                "HR request"), null, UserPrincipal.from(hr));

        assertThat(leave.pendingApprovalCount(hrPrincipal)).isEqualTo(2);
        assertThat(leave.pendingApprovalCount(adminPrincipal)).isEqualTo(1);
        assertThat(leave.pendingApprovalCount(employeePrincipal)).isZero();
    }

    @Test
    void dashboardCountsEveryNonPresentEmployeeAsAbsent() {
        var application = leave.apply(new LeaveApplicationRequest(LeaveType.SICK,
                java.time.LocalDate.parse("2025-01-06"), java.time.LocalDate.parse("2025-01-06"),
                "Unwell"), null, employeePrincipal);
        leave.decide(application.id(),
                new LeaveDecisionRequest(LeaveStatus.APPROVED, "Approved sick leave"), hrPrincipal);

        assertThat(attendance.team(java.time.LocalDate.parse("2025-01-06")))
                .filteredOn(member -> member.userId().equals(employee.getId()))
                .singleElement()
                .satisfies(member -> {
                    assertThat(member.status()).isEqualTo("On leave");
                    assertThat(member.startedAt()).isNull();
                });
        var beforeCutoff = attendance.team(java.time.LocalDate.parse("2025-01-06"));
        long presentBeforeCutoff = beforeCutoff.stream().filter(member -> member.status().equals("Present")).count();
        assertThat(dashboard.view(hrPrincipal).workforce().absent())
                .isEqualTo(beforeCutoff.size() - presentBeforeCutoff);

        clock.setInstant(Instant.parse("2025-01-06T13:01:00Z"));
        var afterCutoff = attendance.team(java.time.LocalDate.parse("2025-01-06"));
        long presentAfterCutoff = afterCutoff.stream().filter(member -> member.status().equals("Present")).count();
        assertThat(afterCutoff)
                .filteredOn(member -> member.userId().equals(employee.getId()))
                .singleElement()
                .satisfies(member -> assertThat(member.status()).isEqualTo("On leave"));
        assertThat(dashboard.view(hrPrincipal).workforce().absent())
                .isEqualTo(afterCutoff.size() - presentAfterCutoff);

        clock.setInstant(Instant.parse("2025-01-05T13:01:00Z"));
        var holidayTeam = attendance.team(java.time.LocalDate.parse("2025-01-05"));
        assertThat(holidayTeam).allSatisfy(member -> assertThat(member.status()).isEqualTo("Holiday"));
        assertThat(dashboard.view(hrPrincipal).workforce().absent()).isEqualTo(holidayTeam.size());
    }

    @Test
    void dashboardUsesSelectedHistoricalDateAndRejectsFutureDates() {
        LocalDate historicalDate = LocalDate.parse("2025-01-05");
        var response = dashboard.view(hrPrincipal, historicalDate);

        assertThat(response.date()).isEqualTo(historicalDate);
        assertThat(response.today()).isEqualTo(LocalDate.parse("2025-01-06"));
        assertThat(response.team()).allSatisfy(member -> assertThat(member.status()).isEqualTo("Holiday"));
        assertThat(response.workforce().absent()).isEqualTo(response.workforce().total());
        assertThatThrownBy(() -> dashboard.view(hrPrincipal, LocalDate.parse("2025-01-07")))
                .isInstanceOfSatisfying(ApiException.class, exception ->
                        assertThat(exception.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    private UserAccount createUser(UserRole role) {
        String unique = UUID.randomUUID().toString();
        return users.saveAndFlush(UserAccount.create(
                "LV-" + unique.substring(0, 8),
                "leave-" + unique,
                "leave-" + unique + "@example.test",
                "Leave " + role.name(),
                "not-used-by-this-test",
                role,
                false
        ));
    }

    private void clearLeaveData() {
        for (var attachment : attachments.findAll()) {
            try {
                fileStorage.delete(attachment.getStoredFilename());
            } catch (IOException exception) {
                throw new IllegalStateException("Could not clean a leave test attachment", exception);
            }
        }
        jdbcTemplate.update("DELETE FROM leave_attachments");
        jdbcTemplate.update("DELETE FROM leave_requests");
        jdbcTemplate.update("DELETE FROM leave_balances");
    }

    @TestConfiguration
    static class ClockTestConfiguration {
        @Bean
        @Primary
        MutableClock mutableClock() {
            return new MutableClock(MONDAY_0929);
        }
    }

    static class MutableClock extends java.time.Clock {
        private volatile Instant instant;

        MutableClock(Instant initial) {
            instant = initial;
        }

        void setInstant(Instant instant) {
            this.instant = instant;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public java.time.Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
