package com.sargsoftech.sargcrm.repository;

import com.sargsoftech.sargcrm.entity.LeaveRequest;
import com.sargsoftech.sargcrm.entity.LeaveStatus;
import com.sargsoftech.sargcrm.entity.UserRole;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.Collection;

public interface LeaveRequestRepository extends JpaRepository<LeaveRequest, String> {

    List<LeaveRequest> findAllByApplicant_IdOrderByCreatedAtDesc(String applicantId);

    List<LeaveRequest> findAllByOrderByCreatedAtDesc();

    @Query("""
            select count(request) from LeaveRequest request
            where request.status = :status
              and request.applicant.role in :applicantRoles
              and request.applicant.id <> :actorId
            """)
    long countByStatusAndApplicantRolesNotActor(
            @Param("status") LeaveStatus status,
            @Param("applicantRoles") Collection<UserRole> applicantRoles,
            @Param("actorId") String actorId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select request from LeaveRequest request where request.id = :requestId")
    Optional<LeaveRequest> findByIdForUpdate(@Param("requestId") String requestId);
}
