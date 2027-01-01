package com.sargsoftech.sargcrm.dto;

import java.time.LocalDate;
import java.util.List;

public record DashboardResponse(
        String greeting,
        AttendanceSummaryResponse attendance,
        WorkforceSummaryResponse workforce,
        List<FeedItemResponse> feed,
        List<AttendanceTeamMemberResponse> team,
        LocalDate date,
        LocalDate today
) {
}
