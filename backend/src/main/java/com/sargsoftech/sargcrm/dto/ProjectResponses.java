package com.sargsoftech.sargcrm.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class ProjectResponses {
    private ProjectResponses() {
    }

    public record Project(String id, String name, String client, String projectManagerId,
                          String projectManagerName, String teamLeaderId, String teamLeaderName,
                          LocalDate startDate, LocalDate endDate, String description, String requirements,
                          String status, long taskCount, long completedTasks, List<Member> members,
                          List<Module> modules) {
    }

    public record Member(String userId, String displayName, String role, String memberRole) {
    }

    public record Module(String id, String name, String description, String status) {
    }

    public record Task(String id, String projectId, String projectName, String assigneeId,
                       String assigneeName, String title, String priority, LocalDate dueDate,
                       String description, String status, Instant createdAt, Instant updatedAt) {
    }

    public record Comment(String id, String authorId, String authorName, String body, Instant createdAt) {
    }

    public record DailyReport(String id, String projectId, String projectName, String userId,
                              String userName, String createdById, String createdByName,
                              LocalDate reportDate, String workDone, BigDecimal hours,
                              String blockers, String nextPlan, Instant createdAt) {
    }
}
