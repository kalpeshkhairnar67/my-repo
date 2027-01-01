package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.dto.AttendanceCorrectionRequest;
import com.sargsoftech.sargcrm.entity.AttendanceType;
import com.sargsoftech.sargcrm.entity.AttendanceWorkMode;
import com.sargsoftech.sargcrm.entity.CalendarDayType;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.dto.CalendarDayRequest;
import com.sargsoftech.sargcrm.dto.AttendancePolicyRequest;
import com.sargsoftech.sargcrm.repository.AttendanceSessionRepository;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import com.sargsoftech.sargcrm.service.AttendanceService;
import com.sargsoftech.sargcrm.service.AttendancePolicyService;
import com.sargsoftech.sargcrm.service.OfficeCalendarService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@Import(AttendanceIntegrationTest.ClockTestConfiguration.class)
class AttendanceIntegrationTest {

    private static final Instant MONDAY_0929 = Instant.parse("2025-01-06T03:59:00Z");
    private static final Instant MONDAY_0930 = Instant.parse("2025-01-06T04:00:00Z");

    @Autowired
    private AttendanceService attendance;

    @Autowired
    private AttendancePolicyService policies;

    @Autowired
    private OfficeCalendarService calendar;

    @Autowired
    private UserAccountRepository users;

    @Autowired
    private AttendanceSessionRepository sessions;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private MutableClock clock;

    private UserAccount employee;
    private UserPrincipal principal;
    private UserAccount admin;
    private UserPrincipal adminPrincipal;

    @BeforeEach
    void setUp() {
        clearAttendanceData();
        clock.setInstant(MONDAY_0929);
        employee = users.saveAndFlush(UserAccount.create(
                "ATT-" + UUID.randomUUID(),
                "attendance-" + UUID.randomUUID(),
                "attendance-" + UUID.randomUUID() + "@example.test",
                "Attendance Employee",
                "not-used-by-this-test",
                UserRole.EMPLOYEE,
                false
        ));
        principal = UserPrincipal.from(employee);
        admin = users.saveAndFlush(UserAccount.create(
                "ADM-" + UUID.randomUUID(),
                "admin-" + UUID.randomUUID(),
                "admin-" + UUID.randomUUID() + "@example.test",
                "Attendance Admin",
                "not-used-by-this-test",
                UserRole.ADMIN,
                false
        ));
        adminPrincipal = UserPrincipal.from(admin);
    }

    @AfterEach
    void cleanUp() {
        clearAttendanceData();
    }

    @Test
    void checkInAt929IsOvertimeAndAt930IsRegular() {
        clock.setInstant(MONDAY_0929);
        attendance.checkIn(principal);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getSessionType())
                .isEqualTo(AttendanceType.OVERTIME);

        sessions.deleteAll();
        clock.setInstant(MONDAY_0930);
        attendance.checkIn(principal);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getSessionType())
                .isEqualTo(AttendanceType.REGULAR);
    }

    @Test
    void regularSessionAutoClosesAt1830AndManualRecheckInStartsOvertime() {
        clock.setInstant(MONDAY_0930);
        attendance.checkIn(principal);

        Instant checkout = Instant.parse("2025-01-06T13:00:00Z");
        clock.setInstant(checkout);
        assertThat(attendance.autoCheckoutPastRegularSessions()).isEqualTo(1);
        var closed = sessions.findAll().getFirst();
        assertThat(closed.getCheckedOutAt()).isEqualTo(checkout);

        clock.setInstant(Instant.parse("2025-01-06T13:01:00Z"));
        attendance.checkIn(principal);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getSessionType())
                .isEqualTo(AttendanceType.OVERTIME);
    }

    @Test
    void overtimeSessionSplitsAt930OnMondayButNotAt929() {
        clock.setInstant(Instant.parse("2025-01-05T16:00:00Z"));
        attendance.checkIn(principal);

        clock.setInstant(MONDAY_0929);
        assertThat(attendance.splitOvertimeAtWorkingDayStart()).isZero();
        clock.setInstant(MONDAY_0930);
        assertThat(attendance.splitOvertimeAtWorkingDayStart()).isEqualTo(1);

        var segments = sessions.findAllByUser_IdAndStartedAtGreaterThanEqualAndStartedAtLessThanOrderByStartedAtAsc(
                employee.getId(),
                Instant.parse("2025-01-05T00:00:00Z"),
                Instant.parse("2025-01-07T00:00:00Z")
        );
        assertThat(segments).hasSize(2);
        assertThat(segments.get(0).getSessionType()).isEqualTo(AttendanceType.OVERTIME);
        assertThat(segments.get(0).getCheckedOutAt()).isEqualTo(MONDAY_0930);
        assertThat(segments.get(1).getSessionType()).isEqualTo(AttendanceType.REGULAR);
        assertThat(segments.get(1).getStartedAt()).isEqualTo(MONDAY_0930);
        assertThat(segments.get(1).getSegmentGroupId()).isEqualTo(segments.get(0).getSegmentGroupId());
        assertThat(attendance.summary(principal).week()).hasSize(7);
        assertThat(attendance.summary(principal).week().getFirst().date()).isEqualTo(java.time.LocalDate.parse("2025-01-06"));
        assertThat(attendance.summary(principal).weeklyTargetSeconds()).isEqualTo(54 * 60 * 60L);
    }

    @Test
    void sundayIsHolidayButSaturdayIsWorkingByDefault() {
        clock.setInstant(Instant.parse("2025-01-12T04:30:00Z"));
        attendance.checkIn(principal);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getSessionType())
                .isEqualTo(AttendanceType.OVERTIME);

        sessions.deleteAll();
        clock.setInstant(Instant.parse("2025-01-11T04:30:00Z"));
        attendance.checkIn(principal);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getSessionType())
                .isEqualTo(AttendanceType.REGULAR);

        sessions.deleteAll();
        calendar.setDay(java.time.LocalDate.parse("2025-01-11"),
                new CalendarDayRequest(CalendarDayType.HOLIDAY, "Public holiday"),
                admin.getId());
        attendance.checkIn(principal);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getSessionType())
                .isEqualTo(AttendanceType.OVERTIME);
    }

    @Test
    void overtimeOverTwelveHoursIsFlaggedAndCorrectionClearsReview() {
        clock.setInstant(Instant.parse("2025-01-05T15:00:00Z"));
        attendance.checkIn(principal);

        clock.setInstant(MONDAY_0930);
        attendance.splitOvertimeAtWorkingDayStart();
        var overtime = sessions.findAll().stream()
                .filter(session -> session.getSessionType() == AttendanceType.OVERTIME)
                .findFirst()
                .orElseThrow();
        assertThat(overtime.isOvertimeReviewRequired()).isTrue();
        assertThat(attendance.overtimeReviews()).hasSize(1);
        assertThat(attendance.summary(principal, LocalDate.parse("2025-01-05")).overtimeSecondsThisWeek())
                .isEqualTo(13 * 60 * 60L);

        clock.setInstant(Instant.parse("2025-01-06T04:30:00Z"));
        attendance.correctOvertime(
                overtime.getId(),
                new AttendanceCorrectionRequest(Instant.parse("2025-01-06T04:15:00Z"), "Reviewed with manager"),
                adminPrincipal
        );
        assertThat(sessions.findById(overtime.getId()).orElseThrow().isOvertimeReviewRequired()).isFalse();
        assertThat(attendance.overtimeReviews()).isEmpty();
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM attendance_corrections", Integer.class)).isEqualTo(1);
    }

    @Test
    void attendanceScheduleAndWeeklyTargetAreFixed() {
        var policy = policies.view();
        assertThat(policy.workStart()).isEqualTo(LocalTime.of(9, 30));
        assertThat(policy.workEnd()).isEqualTo(LocalTime.of(18, 30));
        assertThat(policy.weeklyTargetHours()).isEqualTo(54);
        assertThatThrownBy(() -> policies.update(
                new AttendancePolicyRequest(LocalTime.of(9, 0), LocalTime.of(18, 0), 45, 270, 12),
                admin.getId()
        )).isInstanceOf(com.sargsoftech.sargcrm.exception.ApiException.class)
                .hasMessageContaining("54-hour weekly target");
    }

    @Test
    void mysqlConstraintAllowsOnlyOneOpenSessionPerUser() {
        sessions.saveAndFlush(com.sargsoftech.sargcrm.entity.AttendanceSession.start(
                employee, MONDAY_0929, AttendanceType.OVERTIME, null
        ));
        assertThatThrownBy(() -> sessions.saveAndFlush(com.sargsoftech.sargcrm.entity.AttendanceSession.start(
                employee, MONDAY_0930, AttendanceType.REGULAR, null
        ))).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void workModePersistsAcrossHistoryTeamViewAndAutomaticSessionSplit() {
        clock.setInstant(MONDAY_0929);
        attendance.checkIn(principal, AttendanceWorkMode.WFH);

        assertThat(attendance.summary(principal).workMode()).isEqualTo(AttendanceWorkMode.WFH);
        assertThat(sessions.findByUser_IdAndCheckedOutAtIsNull(employee.getId()).orElseThrow().getWorkMode())
                .isEqualTo(AttendanceWorkMode.WFH);

        clock.setInstant(MONDAY_0930);
        assertThat(attendance.splitOvertimeAtWorkingDayStart()).isEqualTo(1);

        var history = attendance.history(
                principal,
                java.time.LocalDate.parse("2025-01-06"),
                java.time.LocalDate.parse("2025-01-06")
        );
        assertThat(history).hasSize(2).allSatisfy(session ->
                assertThat(session.workMode()).isEqualTo(AttendanceWorkMode.WFH));
        assertThat(attendance.team(java.time.LocalDate.parse("2025-01-06")))
                .filteredOn(member -> member.userId().equals(employee.getId()))
                .singleElement()
                .satisfies(member -> assertThat(member.workMode()).isEqualTo(AttendanceWorkMode.WFH));
    }

    @Test
    void startupRecoveryUsesTheMissedWorkingDayBoundaries() {
        clock.setInstant(Instant.parse("2025-01-05T16:00:00Z"));
        attendance.checkIn(principal);
        clock.setInstant(Instant.parse("2025-01-07T04:30:00Z"));
        attendance.recoverMissedBoundaries();

        var sessionsByStart = sessions.findAllByUser_IdAndStartedAtGreaterThanEqualAndStartedAtLessThanOrderByStartedAtAsc(
                employee.getId(),
                Instant.parse("2025-01-05T00:00:00Z"),
                Instant.parse("2025-01-08T00:00:00Z")
        );
        assertThat(sessionsByStart).hasSize(2);
        assertThat(sessionsByStart.get(0).getCheckedOutAt()).isEqualTo(MONDAY_0930);
        assertThat(sessionsByStart.get(1).getStartedAt()).isEqualTo(MONDAY_0930);
        assertThat(sessionsByStart.get(1).getCheckedOutAt()).isEqualTo(Instant.parse("2025-01-06T13:00:00Z"));
    }

    private void clearAttendanceData() {
        jdbcTemplate.update("DELETE FROM attendance_corrections");
        jdbcTemplate.update("DELETE FROM attendance_sessions");
        jdbcTemplate.update("DELETE FROM office_calendar_days");
        jdbcTemplate.update("DELETE FROM audit_logs");
        jdbcTemplate.update("DELETE FROM login_events");
        jdbcTemplate.update("DELETE FROM refresh_tokens");
        jdbcTemplate.update("DELETE FROM password_reset_tokens");
        jdbcTemplate.update("DELETE FROM employee_profiles");
        jdbcTemplate.update("DELETE FROM conversation_members");
        jdbcTemplate.update("DELETE FROM notifications");
        jdbcTemplate.update("DELETE FROM users");
        jdbcTemplate.update("UPDATE setup_state SET initialized = FALSE WHERE id = 1");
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
            this.instant = initial;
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
