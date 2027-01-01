package com.sargsoftech.sargcrm.dto;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalDate;

public record DailyReportRequest(
        @NotBlank String projectId,
        @Size(max = 36) String userId,
        @NotNull LocalDate reportDate,
        @NotBlank @Size(max = 3000) String workDone,
        @NotNull @DecimalMin("0.00") @DecimalMax("24.00") BigDecimal hours,
        @Size(max = 2000) String blockers,
        @Size(max = 2000) String nextPlan
) {
    public DailyReportRequest(
            String projectId,
            LocalDate reportDate,
            String workDone,
            BigDecimal hours,
            String blockers,
            String nextPlan
    ) {
        this(projectId, null, reportDate, workDone, hours, blockers, nextPlan);
    }
}
