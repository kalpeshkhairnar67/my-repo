package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.AttendanceTeamMemberResponse;
import com.sargsoftech.sargcrm.dto.DashboardResponse;
import com.sargsoftech.sargcrm.dto.FeedItemResponse;
import com.sargsoftech.sargcrm.dto.WorkforceSummaryResponse;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;

@Service
public class DashboardService {

    private final AttendanceService attendance;
    private final AttendancePolicyService policies;
    private final CommunicationService communication;
    private final LeaveService leaveService;
    private final Clock clock;

    public DashboardService(
            AttendanceService attendance,
            AttendancePolicyService policies,
            CommunicationService communication,
            LeaveService leaveService,
            Clock clock
    ) {
        this.attendance = attendance;
        this.policies = policies;
        this.communication = communication;
        this.leaveService = leaveService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public DashboardResponse view(UserPrincipal principal) {
        return view(principal, null);
    }

    @Transactional(readOnly = true)
    public DashboardResponse view(UserPrincipal principal, LocalDate requestedDate) {
        ZoneId zone = ZoneId.of(policies.getPolicy().getTimezone());
        Instant now = clock.instant();
        LocalDate today = now.atZone(zone).toLocalDate();
        LocalDate date = requestedDate == null ? today : requestedDate;
        if (date.isAfter(today)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Dashboard date cannot be in the future");
        }
        LocalTime time = now.atZone(zone).toLocalTime();
        String greeting = time.isBefore(LocalTime.NOON)
                ? "Good morning"
                : time.isBefore(LocalTime.of(17, 0)) ? "Good afternoon" : "Good evening";

        boolean canSeeTeam = principal.role().equals(UserRole.ADMIN.name())
                || principal.role().equals(UserRole.HR.name());
        List<AttendanceTeamMemberResponse> team = canSeeTeam ? attendance.team(date) : List.of();
        long present = team.stream().filter(member -> member.status().equals("Present")).count();
        long absent = team.size() - present;
        long pendingApprovals = canSeeTeam ? leaveService.pendingApprovalCount(principal) : 0;
        WorkforceSummaryResponse workforce = new WorkforceSummaryResponse(
                team.size(), present, absent, 0, pendingApprovals);
        List<FeedItemResponse> feed = communication.feed().stream()
                .map(item -> new FeedItemResponse(
                        item.id(),
                        item.title(),
                        item.startsAt().toLocalDate(),
                        item.startsAt().toLocalTime().toString(),
                        item.place(),
                        item.description()
                ))
                .toList();
        return new DashboardResponse(greeting, attendance.summary(principal), workforce, feed, team, date, today);
    }

}
