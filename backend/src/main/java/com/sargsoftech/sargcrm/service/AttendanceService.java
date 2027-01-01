package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.AttendanceCorrectionRequest;
import com.sargsoftech.sargcrm.dto.AttendanceDayResponse;
import com.sargsoftech.sargcrm.dto.AttendanceHistoryResponse;
import com.sargsoftech.sargcrm.dto.AttendanceReviewResponse;
import com.sargsoftech.sargcrm.dto.AttendanceSummaryResponse;
import com.sargsoftech.sargcrm.dto.AttendanceTeamMemberResponse;
import com.sargsoftech.sargcrm.entity.AttendanceCloseReason;
import com.sargsoftech.sargcrm.entity.AttendancePolicy;
import com.sargsoftech.sargcrm.entity.AttendanceSession;
import com.sargsoftech.sargcrm.entity.AttendanceType;
import com.sargsoftech.sargcrm.entity.AttendanceWorkMode;
import com.sargsoftech.sargcrm.entity.CalendarDayType;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.AttendanceSessionRepository;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class AttendanceService {

    private final AttendanceSessionRepository sessions;
    private final UserAccountRepository users;
    private final AttendancePolicyService policies;
    private final OfficeCalendarService calendar;
    private final AuditService auditService;
    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public AttendanceService(
            AttendanceSessionRepository sessions,
            UserAccountRepository users,
            AttendancePolicyService policies,
            OfficeCalendarService calendar,
            AuditService auditService,
            JdbcTemplate jdbcTemplate,
            Clock clock
    ) {
        this.sessions = sessions;
        this.users = users;
        this.policies = policies;
        this.calendar = calendar;
        this.auditService = auditService;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    @Transactional
    public AttendanceSummaryResponse checkIn(UserPrincipal principal) {
        return checkIn(principal, AttendanceWorkMode.WFO);
    }

    @Transactional
    public AttendanceSummaryResponse checkIn(UserPrincipal principal, AttendanceWorkMode workMode) {
        UserAccount user = users.findById(principal.id())
                .filter(UserAccount::isActive)
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Authentication required"));
        Instant now = clock.instant();
        AttendancePolicy policy = policies.getPolicy();
        ZoneId zone = ZoneId.of(policy.getTimezone());
        LocalDate today = now.atZone(zone).toLocalDate();

        splitOvertimeForDate(today, now, policy);
        var existing = sessions.findOpenForUser(user.getId());
        if (existing.isPresent()) {
            AttendanceSession open = existing.get();
            if (open.getSessionType() != AttendanceType.REGULAR
                    || now.isBefore(max(open.getStartedAt(), workEnd(open.getStartedAt().atZone(zone).toLocalDate(), policy, zone)))) {
                return summaryForUser(user.getId(), now, policy);
            }
            Instant scheduledEnd = max(open.getStartedAt(), workEnd(open.getStartedAt().atZone(zone).toLocalDate(), policy, zone));
            open.close(scheduledEnd, AttendanceCloseReason.AUTO_CHECKOUT, false);
            sessions.saveAndFlush(open);
            auditService.record(user.getId(), "ATTENDANCE_AUTO_CHECKOUT", "attendance_session", open.getId());
        }

        LocalTime time = now.atZone(zone).toLocalTime();
        AttendanceType type = calendar.isWorkingDay(today)
                && !time.isBefore(policy.getWorkStart())
                && time.isBefore(policy.getWorkEnd())
                ? AttendanceType.REGULAR
                : AttendanceType.OVERTIME;
        sessions.save(AttendanceSession.start(user, now, type, null, workMode));
        auditService.record(user.getId(), "ATTENDANCE_CHECK_IN", "attendance_session", user.getId());
        return summaryForUser(user.getId(), now, policy);
    }

    @Transactional
    public AttendanceSummaryResponse checkOut(UserPrincipal principal) {
        Instant now = clock.instant();
        AttendancePolicy policy = policies.getPolicy();
        ZoneId zone = ZoneId.of(policy.getTimezone());
        splitOvertimeForDate(now.atZone(zone).toLocalDate(), now, policy);

        var open = sessions.findOpenForUser(principal.id());
        if (open.isEmpty()) {
            return summaryForUser(principal.id(), now, policy);
        }

        AttendanceSession session = open.get();
        Instant checkoutAt = now;
        AttendanceCloseReason reason = AttendanceCloseReason.MANUAL;
        if (session.getSessionType() == AttendanceType.REGULAR) {
            Instant scheduledEnd = workEnd(session.getStartedAt().atZone(zone).toLocalDate(), policy, zone);
            scheduledEnd = max(session.getStartedAt(), scheduledEnd);
            if (!now.isBefore(scheduledEnd)) {
                checkoutAt = scheduledEnd;
                reason = AttendanceCloseReason.AUTO_CHECKOUT;
            }
        }
        boolean needsReview = session.getSessionType() == AttendanceType.OVERTIME
                && exceedsOvertimeReviewWindow(session.getStartedAt(), checkoutAt, policy);
        session.close(checkoutAt, reason, needsReview);
        sessions.saveAndFlush(session);
        auditService.record(principal.id(), "ATTENDANCE_CHECK_OUT", "attendance_session", session.getId());
        return summaryForUser(principal.id(), now, policy);
    }

    @Transactional(readOnly = true)
    public AttendanceSummaryResponse summary(UserPrincipal principal) {
        return summaryForUser(principal.id(), clock.instant(), policies.getPolicy());
    }

    @Transactional(readOnly = true)
    public AttendanceSummaryResponse summary(UserPrincipal principal, LocalDate weekOf) {
        return summaryForUser(principal.id(), clock.instant(), policies.getPolicy(), weekOf);
    }

    @Transactional(readOnly = true)
    public List<AttendanceHistoryResponse> history(UserPrincipal principal, LocalDate from, LocalDate to) {
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) > 366) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Attendance range must be valid and no longer than one year");
        }
        AttendancePolicy policy = policies.getPolicy();
        ZoneId zone = ZoneId.of(policy.getTimezone());
        Instant start = from.atStartOfDay(zone).toInstant();
        Instant end = to.plusDays(1).atStartOfDay(zone).toInstant();
        Instant now = clock.instant();
        return sessions.findAllByUser_IdAndStartedAtGreaterThanEqualAndStartedAtLessThanOrderByStartedAtAsc(
                        principal.id(), start, end)
                .stream()
                .map(session -> new AttendanceHistoryResponse(
                        session.getId(),
                        session.getStartedAt(),
                        session.getCheckedOutAt(),
                        session.getSessionType(),
                        session.getWorkMode(),
                        session.getCloseReason(),
                        countedDuration(session, now, policy),
                        isAwaitingReview(session, now, policy)
                ))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<AttendanceTeamMemberResponse> team(LocalDate date) {
        AttendancePolicy policy = policies.getPolicy();
        ZoneId zone = ZoneId.of(policy.getTimezone());
        Instant start = date.atStartOfDay(zone).toInstant();
        Instant end = date.plusDays(1).atStartOfDay(zone).toInstant();
        Instant now = clock.instant();
        Map<LocalDate, CalendarDayType> calendarOverrides = calendar.overrides(date, date);
        boolean workingDay = isWorkingDay(date, calendarOverrides);

        Map<String, List<AttendanceSession>> sessionsByUser = sessions
                .findAllByStartedAtGreaterThanEqualAndStartedAtLessThanOrderByStartedAtAsc(start, end)
                .stream()
                .collect(Collectors.groupingBy(session -> session.getUser().getId()));
        for (AttendanceSession open : sessions.findAllByCheckedOutAtIsNull()) {
            if (open.getStartedAt().isBefore(start) && open.getStartedAt().isBefore(end)) {
                sessionsByUser.computeIfAbsent(open.getUser().getId(), ignored -> new ArrayList<>()).add(open);
            }
        }
        Set<String> approvedLeave = new HashSet<>(jdbcTemplate.queryForList("""
                SELECT applicant_id FROM leave_requests
                WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?
                """, String.class, date, date));

        return users.findAllByOrderByDisplayNameAsc().stream()
                .filter(UserAccount::isActive)
                .map(user -> {
                    List<AttendanceSession> daySessions = sessionsByUser.getOrDefault(user.getId(), List.of());
                    AttendanceSession open = daySessions.stream()
                            .filter(session -> session.getCheckedOutAt() == null)
                            .findFirst()
                            .orElse(null);
                    boolean attended = !daySessions.isEmpty();
                    AttendanceSession latest = daySessions.stream()
                            .max(java.util.Comparator.comparing(AttendanceSession::getStartedAt))
                            .orElse(null);
                    String status = attended ? "Present"
                            : approvedLeave.contains(user.getId()) ? "On leave"
                            : dayStatus(date, daySessions, now, policy, zone, workingDay);
                    return new AttendanceTeamMemberResponse(
                            user.getId(),
                            user.getEmployeeId(),
                            user.getDisplayName(),
                            user.getRole(),
                            status,
                            open != null ? open.getStartedAt()
                                    : daySessions.stream().map(AttendanceSession::getStartedAt).min(Instant::compareTo).orElse(null),
                            open != null,
                            open != null ? open.getWorkMode() : latest == null ? null : latest.getWorkMode()
                    );
                })
                .toList();
    }

    @Transactional(readOnly = true)
    public List<AttendanceReviewResponse> overtimeReviews() {
        Instant now = clock.instant();
        return sessions.findAllByOvertimeReviewRequiredTrueOrderByStartedAtAsc()
                .stream()
                .map(session -> new AttendanceReviewResponse(
                        session.getId(),
                        session.getUser().getId(),
                        session.getUser().getEmployeeId(),
                        session.getUser().getDisplayName(),
                        session.getStartedAt(),
                        session.getCheckedOutAt(),
                        session.getSessionType(),
                        session.getWorkMode(),
                        session.getCloseReason(),
                        Math.max(0, Duration.between(
                                session.getStartedAt(),
                                session.getCheckedOutAt() == null ? now : session.getCheckedOutAt()
                        ).getSeconds())
                ))
                .toList();
    }

    @Transactional
    public int autoCheckoutPastRegularSessions() {
        Instant now = clock.instant();
        AttendancePolicy policy = policies.getPolicy();
        ZoneId zone = ZoneId.of(policy.getTimezone());
        int closed = 0;
        for (AttendanceSession session : sessions.findAllOpenForUpdate(AttendanceType.REGULAR)) {
            Instant boundary = workEnd(session.getStartedAt().atZone(zone).toLocalDate(), policy, zone);
            boundary = max(session.getStartedAt(), boundary);
            if (!now.isBefore(boundary)) {
                session.close(boundary, AttendanceCloseReason.AUTO_CHECKOUT, false);
                sessions.save(session);
                auditService.record(null, "ATTENDANCE_AUTO_CHECKOUT", "attendance_session", session.getId());
                closed++;
            }
        }
        return closed;
    }

    @Transactional
    public int splitOvertimeAtWorkingDayStart() {
        AttendancePolicy policy = policies.getPolicy();
        ZoneId zone = ZoneId.of(policy.getTimezone());
        Instant now = clock.instant();
        return splitOvertimeForDate(now.atZone(zone).toLocalDate(), now, policy);
    }

    @Transactional
    public int flagStaleOvertimeSessions() {
        Instant now = clock.instant();
        AttendancePolicy policy = policies.getPolicy();
        int flagged = 0;
        for (AttendanceSession session : sessions.findAllOpenForUpdate(AttendanceType.OVERTIME)) {
            if (exceedsOvertimeReviewWindow(session.getStartedAt(), now, policy)
                    && !session.isOvertimeReviewRequired()) {
                session.flagOvertimeForReview();
                sessions.save(session);
                auditService.record(null, "OVERTIME_FLAGGED_FOR_REVIEW", "attendance_session", session.getId());
                flagged++;
            }
        }
        return flagged;
    }

    @Transactional
    public void recoverMissedBoundaries() {
        autoCheckoutPastRegularSessions();
        splitOvertimeAtWorkingDayStart();
        flagStaleOvertimeSessions();
    }

    @Transactional
    public AttendanceHistoryResponse correctOvertime(
            String sessionId,
            AttendanceCorrectionRequest request,
            UserPrincipal actor
    ) {
        AttendanceSession session = sessions.findByIdForUpdate(sessionId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Attendance session not found"));
        Instant now = clock.instant();
        if (session.getSessionType() != AttendanceType.OVERTIME || !session.isOvertimeReviewRequired()) {
            throw new ApiException(HttpStatus.CONFLICT, "This overtime session does not require review");
        }
        if (!request.correctedCheckOutAt().isAfter(session.getStartedAt())
                || request.correctedCheckOutAt().isAfter(now)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Corrected checkout must be after check-in and not in the future");
        }
        Instant previousCheckout = session.getCheckedOutAt();
        session.correctCheckout(request.correctedCheckOutAt());
        sessions.save(session);
        jdbcTemplate.update(
                "INSERT INTO attendance_corrections (id, session_id, corrected_by, previous_check_out_at, corrected_check_out_at, reason) VALUES (?, ?, ?, ?, ?, ?)",
                UUID.randomUUID().toString(),
                session.getId(),
                actor.id(),
                previousCheckout == null ? null : Timestamp.from(previousCheckout),
                Timestamp.from(request.correctedCheckOutAt()),
                request.reason().trim()
        );
        auditService.record(actor.id(), "OVERTIME_CORRECTED", "attendance_session", session.getId());
        return new AttendanceHistoryResponse(
                session.getId(),
                session.getStartedAt(),
                session.getCheckedOutAt(),
                session.getSessionType(),
                session.getWorkMode(),
                session.getCloseReason(),
                countedDuration(session, now, policies.getPolicy()),
                false
        );
    }

    private int splitOvertimeForDate(LocalDate date, Instant now, AttendancePolicy policy) {
        ZoneId zone = ZoneId.of(policy.getTimezone());
        int split = 0;
        for (AttendanceSession session : sessions.findAllOpenForUpdate(AttendanceType.OVERTIME)) {
            LocalDate candidate = session.getStartedAt().atZone(zone).toLocalDate();
            while (!candidate.isAfter(date)) {
                if (calendar.isWorkingDay(candidate)) {
                    Instant boundary = candidate.atTime(policy.getWorkStart()).atZone(zone).toInstant();
                    if (session.getStartedAt().isBefore(boundary)) {
                        if (!now.isBefore(boundary)) {
                            split += splitOvertimeSession(session, candidate, boundary, now, policy, zone);
                        }
                        break;
                    }
                }
                candidate = candidate.plusDays(1);
            }
        }
        return split;
    }

    private int splitOvertimeSession(
            AttendanceSession session,
            LocalDate date,
            Instant boundary,
            Instant now,
            AttendancePolicy policy,
            ZoneId zone
    ) {
        boolean needsReview = exceedsOvertimeReviewWindow(session.getStartedAt(), boundary, policy);
        session.close(boundary, AttendanceCloseReason.AUTO_SPLIT, needsReview);
        sessions.saveAndFlush(session);
        AttendanceSession regularSegment = AttendanceSession.start(
                session.getUser(), boundary, AttendanceType.REGULAR, session.getSegmentGroupId(), session.getWorkMode());
        Instant scheduledEnd = max(boundary, workEnd(date, policy, zone));
        if (!now.isBefore(scheduledEnd)) {
            regularSegment.close(scheduledEnd, AttendanceCloseReason.AUTO_CHECKOUT, false);
        }
        sessions.save(regularSegment);
        auditService.record(null, "ATTENDANCE_AUTO_SPLIT", "attendance_session", session.getId());
        return 1;
    }

    private AttendanceSummaryResponse summaryForUser(String userId, Instant now, AttendancePolicy policy) {
        return summaryForUser(userId, now, policy, null);
    }

    private AttendanceSummaryResponse summaryForUser(
            String userId,
            Instant now,
            AttendancePolicy policy,
            LocalDate weekOf
    ) {
        ZoneId zone = ZoneId.of(policy.getTimezone());
        LocalDate today = now.atZone(zone).toLocalDate();
        LocalDate weekStart = (weekOf == null ? today : weekOf)
                .with(TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY));
        Instant rangeStart = weekStart.atStartOfDay(zone).toInstant();
        Instant rangeEnd = weekStart.plusWeeks(1).atStartOfDay(zone).toInstant();
        Map<LocalDate, CalendarDayType> calendarOverrides = calendar.overrides(weekStart, weekStart.plusDays(6));
        List<AttendanceSession> weekSessions = sessions
                .findAllByUser_IdAndStartedAtGreaterThanEqualAndStartedAtLessThanOrderByStartedAtAsc(
                        userId, rangeStart, rangeEnd);
        Map<LocalDate, List<AttendanceSession>> byDate = weekSessions.stream()
                .collect(Collectors.groupingBy(session -> session.getStartedAt().atZone(zone).toLocalDate()));

        List<AttendanceDayResponse> days = new ArrayList<>(7);
        long regularThisWeek = 0;
        long overtimeThisWeek = 0;
        for (int day = 0; day < 7; day++) {
            LocalDate date = weekStart.plusDays(day);
            List<AttendanceSession> daily = byDate.getOrDefault(date, List.of());
            long regular = daily.stream()
                    .filter(session -> session.getSessionType() == AttendanceType.REGULAR)
                    .mapToLong(session -> countedDuration(session, now, policy))
                    .sum();
            long overtime = daily.stream()
                    .filter(session -> session.getSessionType() == AttendanceType.OVERTIME)
                    .mapToLong(session -> countedDuration(session, now, policy))
                    .sum();
            days.add(new AttendanceDayResponse(
                    date, dayStatus(date, daily, now, policy, zone, isWorkingDay(date, calendarOverrides)),
                    regular, overtime));
            regularThisWeek += regular;
            overtimeThisWeek += overtime;
        }

        AttendanceSession open = sessions.findByUser_IdAndCheckedOutAtIsNull(userId).orElse(null);
        long todayRegular = days.stream()
                .filter(day -> day.date().equals(today))
                .mapToLong(AttendanceDayResponse::regularSeconds)
                .findFirst()
                .orElse(0);
        return new AttendanceSummaryResponse(
                open != null,
                open == null ? null : open.getStartedAt(),
                open == null ? null : open.getWorkMode(),
                todayRegular,
                regularThisWeek,
                overtimeThisWeek,
                policy.getWeeklyTargetHours() * 3600L,
                days
        );
    }

    private String dayStatus(
            LocalDate date,
            List<AttendanceSession> daily,
            Instant now,
            AttendancePolicy policy,
            ZoneId zone,
            boolean workingDay
    ) {
        if (!workingDay) {
            return "Holiday";
        }
        long regularSeconds = daily.stream()
                .filter(session -> session.getSessionType() == AttendanceType.REGULAR)
                .mapToLong(session -> countedDuration(session, now, policy))
                .sum();
        boolean openRegular = daily.stream()
                .anyMatch(session -> session.getSessionType() == AttendanceType.REGULAR && session.getCheckedOutAt() == null);
        if (date.isAfter(now.atZone(zone).toLocalDate())) {
            return "";
        }
        Instant end = workEnd(date, policy, zone);
        boolean dayClosed = date.isBefore(now.atZone(zone).toLocalDate()) || !now.isBefore(end);
        if (!dayClosed) {
            return regularSeconds > 0 || openRegular ? "Present" : "";
        }
        if (regularSeconds >= policy.getLateThresholdMinutes() * 60L) {
            return "Present";
        }
        boolean anySession = !daily.isEmpty();
        return anySession ? "Late" : "Absent";
    }

    private boolean isWorkingDay(LocalDate date, Map<LocalDate, CalendarDayType> overrides) {
        CalendarDayType override = overrides.get(date);
        return override == CalendarDayType.WORKING_SATURDAY
                || (override == null && date.getDayOfWeek() != DayOfWeek.SUNDAY);
    }

    private long countedDuration(AttendanceSession session, Instant now, AttendancePolicy policy) {
        Instant end = session.getCheckedOutAt() == null ? now : session.getCheckedOutAt();
        if (session.getSessionType() == AttendanceType.REGULAR) {
            ZoneId zone = ZoneId.of(policy.getTimezone());
            Instant scheduledEnd = workEnd(session.getStartedAt().atZone(zone).toLocalDate(), policy, zone);
            scheduledEnd = max(session.getStartedAt(), scheduledEnd);
            if (end.isAfter(scheduledEnd)) {
                end = scheduledEnd;
            }
        }
        return Math.max(0, Duration.between(session.getStartedAt(), end).getSeconds());
    }

    private boolean isAwaitingReview(AttendanceSession session, Instant now, AttendancePolicy policy) {
        if (session.getSessionType() != AttendanceType.OVERTIME) {
            return false;
        }
        if (session.isOvertimeReviewRequired()) {
            return true;
        }
        return session.getCheckedOutAt() == null
                && exceedsOvertimeReviewWindow(session.getStartedAt(), now, policy);
    }

    private boolean exceedsOvertimeReviewWindow(Instant start, Instant end, AttendancePolicy policy) {
        return Duration.between(start, end).compareTo(Duration.ofHours(policy.getOvertimeReviewHours())) > 0;
    }

    private Instant workEnd(LocalDate date, AttendancePolicy policy, ZoneId zone) {
        return LocalDateTime.of(date, policy.getWorkEnd()).atZone(zone).toInstant();
    }

    private Instant max(Instant first, Instant second) {
        return first.isAfter(second) ? first : second;
    }
}
