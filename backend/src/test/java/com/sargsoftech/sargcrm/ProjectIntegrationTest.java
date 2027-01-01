package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.dto.DailyReportRequest;
import com.sargsoftech.sargcrm.dto.ProjectRequest;
import com.sargsoftech.sargcrm.dto.TaskCommentRequest;
import com.sargsoftech.sargcrm.dto.TaskCreateRequest;
import com.sargsoftech.sargcrm.dto.TaskStatusRequest;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import com.sargsoftech.sargcrm.service.ProjectService;
import com.sargsoftech.sargcrm.service.PrivateAttachmentStorageService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.io.IOException;
import org.springframework.mock.web.MockMultipartFile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
class ProjectIntegrationTest {

    @Autowired
    private ProjectService projects;

    @Autowired
    private UserAccountRepository users;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PrivateAttachmentStorageService fileStorage;

    private UserAccount admin;
    private UserAccount manager;
    private UserAccount leader;
    private UserAccount employee;
    private UserAccount outsider;
    private UserPrincipal adminPrincipal;
    private UserPrincipal managerPrincipal;
    private UserPrincipal leaderPrincipal;
    private UserPrincipal employeePrincipal;
    private UserPrincipal outsiderPrincipal;
    private String projectId;

    @BeforeEach
    void setUp() {
        admin = createUser(UserRole.ADMIN);
        manager = createUser(UserRole.PROJECT_MANAGER);
        leader = createUser(UserRole.TEAM_LEADER);
        employee = createUser(UserRole.EMPLOYEE);
        outsider = createUser(UserRole.EMPLOYEE);
        adminPrincipal = UserPrincipal.from(admin);
        managerPrincipal = UserPrincipal.from(manager);
        leaderPrincipal = UserPrincipal.from(leader);
        employeePrincipal = UserPrincipal.from(employee);
        outsiderPrincipal = UserPrincipal.from(outsider);
        var project = projects.createProject(new ProjectRequest(
                "Scoped delivery", "Example client", manager.getId(), leader.getId(),
                LocalDate.parse("2026-01-01"), null, "Project description", "Project requirements",
                List.of(employee.getId()), List.of("Design", "API")
        ), managerPrincipal);
        projectId = project.id();
    }

    @AfterEach
    void cleanUp() throws IOException {
        List<String> userIds = List.of(admin.getId(), manager.getId(), leader.getId(),
                employee.getId(), outsider.getId());
        jdbc.update("DELETE FROM notifications WHERE user_id IN (?, ?, ?, ?, ?)",
                userIds.toArray());
        var storedFiles = jdbc.queryForList("""
                SELECT stored_filename FROM files WHERE project_id IN
                    (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?))
                """, String.class, userIds.toArray());
        for (String storedFile : storedFiles) fileStorage.delete(storedFile);
        jdbc.update("""
                DELETE FROM files WHERE project_id IN
                    (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?))
                """, userIds.toArray());
        jdbc.update("""
                DELETE FROM task_comments WHERE task_id IN
                    (SELECT id FROM tasks WHERE project_id IN
                        (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?)))
                """, userIds.toArray());
        jdbc.update("""
                DELETE FROM daily_reports WHERE project_id IN
                    (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?))
                """, userIds.toArray());
        jdbc.update("""
                DELETE FROM tasks WHERE project_id IN
                    (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?))
                """, userIds.toArray());
        jdbc.update("""
                DELETE FROM project_modules WHERE project_id IN
                    (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?))
                """, userIds.toArray());
        jdbc.update("""
                DELETE FROM project_members WHERE project_id IN
                    (SELECT id FROM projects WHERE created_by IN (?, ?, ?, ?, ?))
                """, userIds.toArray());
        jdbc.update("DELETE FROM projects WHERE created_by IN (?, ?, ?, ?, ?)", userIds.toArray());
        users.deleteAllById(userIds);
    }

    @Test
    void projectTasksAndReportsRespectManagerLeaderEmployeeAndOtherUserScope() {
        assertThat(projects.projects(managerPrincipal)).extracting("id").contains(projectId);
        assertThat(projects.projects(leaderPrincipal)).extracting("id").contains(projectId);
        assertThat(projects.projects(employeePrincipal)).extracting("id").contains(projectId);
        assertThat(projects.projects(outsiderPrincipal)).isEmpty();
        assertThat(projects.project(projectId, adminPrincipal).modules())
                .extracting("name").containsExactly("Design", "API");

        var task = projects.createTask(new TaskCreateRequest(
                projectId, employee.getId(), "Implement endpoint", "HIGH",
                LocalDate.parse("2026-02-01"), "Task description"
        ), managerPrincipal);
        var leaderTask = projects.createTask(new TaskCreateRequest(
                projectId, employee.getId(), "Review implementation", "MEDIUM", null, ""
        ), leaderPrincipal);
        assertThat(leaderTask.assigneeId()).isEqualTo(employee.getId());
        assertThat(projects.updateTaskStatus(
                leaderTask.id(), new TaskStatusRequest("COMPLETED"), leaderPrincipal).status())
                .isEqualTo("COMPLETED");
        assertThatThrownBy(() -> projects.tasks(projectId, outsiderPrincipal))
                .isInstanceOf(ApiException.class);
        assertThat(projects.tasks(projectId, employeePrincipal))
                .extracting("id").containsExactlyInAnyOrder(task.id(), leaderTask.id());
        assertThatThrownBy(() -> projects.tasks(projectId, outsiderPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("not authorised");
        assertThatThrownBy(() -> projects.createTask(new TaskCreateRequest(
                projectId, outsider.getId(), "Out of scope", "MEDIUM", null, ""
        ), managerPrincipal)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> projects.updateTaskStatus(task.id(),
                new TaskStatusRequest("COMPLETED"), outsiderPrincipal))
                .isInstanceOf(ApiException.class);

        projects.updateTaskStatus(task.id(), new TaskStatusRequest("IN_PROGRESS"), employeePrincipal);
        assertThat(projects.tasks(projectId, employeePrincipal))
                .filteredOn(item -> item.id().equals(task.id()))
                .singleElement()
                .satisfies(item -> assertThat(item.status()).isEqualTo("IN_PROGRESS"));
        assertThat(projects.addComment(task.id(), new TaskCommentRequest("Started implementation"),
                employeePrincipal).authorId()).isEqualTo(employee.getId());

        var report = projects.createReport(new DailyReportRequest(
                projectId, LocalDate.parse("2026-01-02"), "Implemented the first endpoint",
                new BigDecimal("7.50"), "Waiting for review", "Add integration tests"
        ), employeePrincipal);
        var managerReport = projects.createReport(new DailyReportRequest(
                projectId, employee.getId(), LocalDate.parse("2026-01-03"), "Employee report entered by manager",
                new BigDecimal("6.00"), "", ""
        ), managerPrincipal);
        assertThat(managerReport.userId()).isEqualTo(employee.getId());
        assertThat(managerReport.createdById()).isEqualTo(manager.getId());
        assertThatThrownBy(() -> projects.createReport(new DailyReportRequest(
                projectId, outsider.getId(), LocalDate.parse("2026-01-04"), "Out of project",
                new BigDecimal("1.00"), "", ""
        ), managerPrincipal)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> projects.createReport(new DailyReportRequest(
                projectId, manager.getId(), LocalDate.parse("2026-01-05"), "Employee cannot submit for another member",
                new BigDecimal("1.00"), "", ""
        ), employeePrincipal)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> projects.createReport(new DailyReportRequest(
                projectId, LocalDate.parse("2026-01-02"), "Duplicate report",
                new BigDecimal("1.00"), "", ""
        ), employeePrincipal)).isInstanceOf(ApiException.class).hasMessageContaining("already exists");
        assertThat(projects.reports(projectId, employeePrincipal)).hasSize(2);
        assertThat(projects.reports(projectId, managerPrincipal)).hasSize(2);
        assertThatThrownBy(() -> projects.reports(projectId, outsiderPrincipal))
                .isInstanceOf(ApiException.class);

        MockMultipartFile projectDoc = pdf("project-plan.pdf");
        var projectFile = projects.uploadProjectFile(projectId, projectDoc, managerPrincipal);
        MockMultipartFile taskDoc = pdf("task-note.pdf");
        var taskFile = projects.uploadTaskFile(task.id(), taskDoc, employeePrincipal);
        MockMultipartFile reportDoc = pdf("daily-report.pdf");
        var reportFile = projects.uploadReportFile(report.id(), reportDoc, employeePrincipal);
        assertThat(projects.projectFiles(projectId, employeePrincipal)).extracting("id").contains(projectFile.id());
        assertThat(projects.downloadFile(taskFile.id(), employeePrincipal).content()).startsWith("%PDF-1.6".getBytes());
        assertThat(projects.downloadFile(reportFile.id(), managerPrincipal).content()).startsWith("%PDF-1.6".getBytes());
        assertThatThrownBy(() -> projects.downloadFile(taskFile.id(), outsiderPrincipal))
                .isInstanceOf(ApiException.class);

        var moduleId = projects.project(projectId, managerPrincipal).modules().getFirst().id();
        assertThat(projects.updateModuleStatus(projectId, moduleId,
                new com.sargsoftech.sargcrm.dto.ProjectModuleStatusRequest("IN_PROGRESS"),
                managerPrincipal).status()).isEqualTo("IN_PROGRESS");
        assertThat(projects.updateProjectStatus(projectId,
                new com.sargsoftech.sargcrm.dto.ProjectStatusRequest("ON_HOLD"),
                managerPrincipal).status()).isEqualTo("ON_HOLD");
        assertThatThrownBy(() -> projects.updateProjectStatus(projectId,
                new com.sargsoftech.sargcrm.dto.ProjectStatusRequest("COMPLETED"),
                employeePrincipal)).isInstanceOf(ApiException.class);
    }

    @Test
    void onlyProjectManagersAndAdminsCanCreateProjects() {
        assertThatThrownBy(() -> projects.createProject(new ProjectRequest(
                "Forbidden project", "Client", manager.getId(), leader.getId(),
                LocalDate.parse("2026-01-01"), null, "Description", "Requirements",
                List.of(employee.getId()), List.of()
        ), employeePrincipal)).isInstanceOf(ApiException.class);
    }

    @Test
    void projectManagerCanAssignDirectlyToEmployeesWhenNoLeaderAndCannotCrossProjectScope() {
        var directProject = projects.createProject(new ProjectRequest(
                "Direct assignment", "Example client", manager.getId(), null,
                LocalDate.parse("2026-01-01"), null, "Description", "Requirements",
                List.of(employee.getId()), List.of()
        ), managerPrincipal);
        assertThat(directProject.teamLeaderId()).isNull();
        var task = projects.createTask(new TaskCreateRequest(
                directProject.id(), employee.getId(), "Employee task", "MEDIUM", null, ""
        ), managerPrincipal);
        assertThat(task.assigneeId()).isEqualTo(employee.getId());

        var adminProject = projects.createProject(new ProjectRequest(
                "Admin project", "Example client", null, null,
                LocalDate.parse("2026-01-01"), null, "Description", "Requirements",
                List.of(employee.getId()), List.of()
        ), adminPrincipal);
        assertThatThrownBy(() -> projects.createTask(new TaskCreateRequest(
                adminProject.id(), employee.getId(), "Out of scope", "MEDIUM", null, ""
        ), managerPrincipal)).isInstanceOf(ApiException.class);
    }

    private UserAccount createUser(UserRole role) {
        String unique = UUID.randomUUID().toString();
        return users.saveAndFlush(UserAccount.create("PRJ-" + unique.substring(0, 8),
                "project-" + unique, "project-" + unique + "@example.test",
                "Project " + role.name(), "not-used-by-this-test", role, false));
    }

    private MockMultipartFile pdf(String name) {
        return new MockMultipartFile("file", name, "application/pdf",
                "%PDF-1.6\nproject file".getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}
