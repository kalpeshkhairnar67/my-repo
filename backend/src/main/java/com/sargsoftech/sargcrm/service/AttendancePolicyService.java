package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.AttendancePolicyRequest;
import com.sargsoftech.sargcrm.dto.AttendancePolicyResponse;
import com.sargsoftech.sargcrm.entity.AttendancePolicy;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.AttendancePolicyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalTime;

@Service
public class AttendancePolicyService {

    private static final LocalTime WORK_START = LocalTime.of(9, 30);
    private static final LocalTime WORK_END = LocalTime.of(18, 30);
    private static final int WEEKLY_TARGET_HOURS = 54;

    private final AttendancePolicyRepository policies;
    private final AuditService auditService;

    public AttendancePolicyService(AttendancePolicyRepository policies, AuditService auditService) {
        this.policies = policies;
        this.auditService = auditService;
    }

    @Transactional(readOnly = true)
    public AttendancePolicy getPolicy() {
        return policies.findById(1L).orElseThrow(() -> new IllegalStateException("Attendance policy row is missing"));
    }

    @Transactional(readOnly = true)
    public AttendancePolicyResponse view() {
        return AttendancePolicyResponse.from(getPolicy());
    }

    @Transactional
    public AttendancePolicyResponse update(AttendancePolicyRequest request, String actorId) {
        if (!request.workStart().equals(WORK_START)
                || !request.workEnd().equals(WORK_END)
                || request.weeklyTargetHours() != WEEKLY_TARGET_HOURS) {
            throw new ApiException(
                    HttpStatus.BAD_REQUEST,
                    "Regular hours are fixed at 09:30–18:30 with a 54-hour weekly target"
            );
        }
        if (!request.workStart().isBefore(request.workEnd())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Work start must be earlier than work end");
        }
        AttendancePolicy policy = getPolicy();
        policy.update(
                request.workStart(),
                request.workEnd(),
                request.weeklyTargetHours(),
                request.lateThresholdMinutes(),
                request.overtimeReviewHours()
        );
        policies.save(policy);
        auditService.record(actorId, "ATTENDANCE_POLICY_UPDATED", "attendance_policy", "1");
        return AttendancePolicyResponse.from(policy);
    }
}
