package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.DailyReportRequest;
import com.sargsoftech.sargcrm.dto.ProjectRequest;
import com.sargsoftech.sargcrm.dto.ProjectStatusRequest;
import com.sargsoftech.sargcrm.dto.ProjectModuleStatusRequest;
import com.sargsoftech.sargcrm.dto.ProjectResponses;
import com.sargsoftech.sargcrm.dto.ProjectFileResponse;
import com.sargsoftech.sargcrm.dto.TaskCommentRequest;
import com.sargsoftech.sargcrm.dto.TaskCreateRequest;
import com.sargsoftech.sargcrm.dto.TaskStatusRequest;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class ProjectService {

    private final JdbcTemplate jdbc;
    private final CommunicationService communication;
    private final PrivateAttachmentStorageService fileStorage;

    public ProjectService(
            JdbcTemplate jdbc,
            CommunicationService communication,
            PrivateAttachmentStorageService fileStorage
    ) {
        this.jdbc = jdbc;
        this.communication = communication;
        this.fileStorage = fileStorage;
    }

    @Transactional(readOnly = true)
    public List<ProjectResponses.Project> projects(UserPrincipal actor) {
        String scope = switch (role(actor)) {
            case ADMIN -> "";
            case PROJECT_MANAGER -> "WHERE p.project_manager_id = ?";
            case TEAM_LEADER -> "WHERE p.team_leader_id = ?";
            case EMPLOYEE -> "WHERE EXISTS (SELECT 1 FROM project_members mine WHERE mine.project_id=p.id AND mine.user_id=?)";
            default -> throw forbidden();
        };
        Object[] args = scope.isEmpty() ? new Object[]{} : new Object[]{actor.id()};
        List<ProjectBase> base = jdbc.query("""
                SELECT p.id, p.name, p.client, p.project_manager_id, manager.display_name AS manager_name,
                       p.team_leader_id, leader.display_name AS leader_name, p.start_date, p.end_date,
                       p.description, p.requirements, p.status,
                       COUNT(t.id) AS task_count,
                       SUM(CASE WHEN t.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_tasks
                FROM projects p
                LEFT JOIN users manager ON manager.id = p.project_manager_id
                LEFT JOIN users leader ON leader.id = p.team_leader_id
                LEFT JOIN tasks t ON t.project_id = p.id
                """ + scope + """
                GROUP BY p.id, manager.display_name, leader.display_name
                ORDER BY p.updated_at DESC
                """, (rs, row) -> new ProjectBase(
                rs.getString("id"), rs.getString("name"), rs.getString("client"),
                rs.getString("project_manager_id"), rs.getString("manager_name"),
                rs.getString("team_leader_id"), rs.getString("leader_name"),
                rs.getDate("start_date").toLocalDate(),
                rs.getDate("end_date") == null ? null : rs.getDate("end_date").toLocalDate(),
                rs.getString("description"), rs.getString("requirements"), rs.getString("status"),
                rs.getLong("task_count"), rs.getLong("completed_tasks")
        ), args);
        return base.stream().map(this::expandProject).toList();
    }

    @Transactional
    public ProjectResponses.Project createProject(ProjectRequest request, UserPrincipal actor) {
        if (role(actor) != UserRole.ADMIN && role(actor) != UserRole.PROJECT_MANAGER) throw forbidden();
        if (request.endDate() != null && request.endDate().isBefore(request.startDate())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Project end date cannot be before its start date");
        }
        String managerId = request.projectManagerId();
        if (role(actor) == UserRole.PROJECT_MANAGER) managerId = actor.id();
        if (managerId != null) requireActiveRole(managerId, UserRole.PROJECT_MANAGER);
        if (request.teamLeaderId() != null && !request.teamLeaderId().isBlank()) {
            requireActiveRole(request.teamLeaderId(), UserRole.TEAM_LEADER);
        } else if (role(actor) == UserRole.PROJECT_MANAGER && request.memberIds().isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "A project without a team leader needs at least one employee member");
        }
        List<String> members = request.memberIds().stream().distinct().toList();
        for (String member : members) requireActiveUser(member);

        String projectId = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO projects
                    (id, name, client, project_manager_id, team_leader_id, start_date, end_date,
                     description, requirements, status, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ONGOING', ?)
                """, projectId, request.name().trim(), request.client().trim(), managerId,
                blankToNull(request.teamLeaderId()), request.startDate(), request.endDate(), request.description().trim(),
                request.requirements().trim(), actor.id());
        if (request.teamLeaderId() != null && !request.teamLeaderId().isBlank()) {
            addMember(projectId, request.teamLeaderId(), "TEAM_LEADER");
        }
        if (managerId != null) addMember(projectId, managerId, "PROJECT_MANAGER");
        for (String member : members) addMember(projectId, member, "MEMBER");
        if (request.modules() != null) {
            for (String moduleName : request.modules().stream().map(String::trim).filter(name -> !name.isEmpty()).distinct().toList()) {
                if (moduleName.length() > 180) throw new ApiException(HttpStatus.BAD_REQUEST, "Module names cannot exceed 180 characters");
                jdbc.update("""
                        INSERT INTO project_modules (id, project_id, name) VALUES (?, ?, ?)
                        """, UUID.randomUUID().toString(), projectId, moduleName);
            }
        }
        if (managerId != null && !managerId.equals(actor.id())) {
            communication.notifyUser(managerId, "PROJECT", "Project assigned", request.name().trim(), "/tasks");
        }
        return projects(actor).stream().filter(project -> project.id().equals(projectId)).findFirst().orElseThrow();
    }

    @Transactional(readOnly = true)
    public ProjectResponses.Project project(String projectId, UserPrincipal actor) {
        requireProjectAccess(projectId, actor);
        return projects(actor).stream().filter(project -> project.id().equals(projectId)).findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Project not found"));
    }

    @Transactional
    public ProjectResponses.Project updateProjectStatus(
            String projectId,
            ProjectStatusRequest request,
            UserPrincipal actor
    ) {
        requireProjectManager(projectId, actor);
        String status = request.status().toUpperCase(Locale.ROOT);
        if (!List.of("ONGOING", "COMPLETED", "ON_HOLD").contains(status)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Project status is invalid");
        }
        jdbc.update("UPDATE projects SET status = ?, version = version + 1 WHERE id = ?", status, projectId);
        return project(projectId, actor);
    }

    @Transactional
    public ProjectResponses.Module updateModuleStatus(
            String projectId,
            String moduleId,
            ProjectModuleStatusRequest request,
            UserPrincipal actor
    ) {
        requireProjectManager(projectId, actor);
        String status = request.status().toUpperCase(Locale.ROOT);
        if (!List.of("PENDING", "IN_PROGRESS", "COMPLETED").contains(status)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Module status is invalid");
        }
        if (jdbc.update("""
                UPDATE project_modules SET status = ?, version = version + 1
                WHERE id = ? AND project_id = ?
                """, status, moduleId, projectId) == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Project module not found");
        }
        return jdbc.query("""
                SELECT id, name, description, status FROM project_modules WHERE id = ?
                """, rs -> rs.next() ? new ProjectResponses.Module(
                rs.getString("id"), rs.getString("name"), rs.getString("description"), rs.getString("status")
        ) : null, moduleId);
    }

    @Transactional(readOnly = true)
    public List<ProjectResponses.Task> tasks(String projectId, UserPrincipal actor) {
        List<String> visibleProjects = visibleProjectIds(actor);
        if (projectId != null) {
            requireProjectAccess(projectId, actor);
            if (role(actor) == UserRole.EMPLOYEE) {
                return taskRows("""
                        WHERE t.project_id = ? AND t.assignee_id = ?
                        ORDER BY t.due_date, t.created_at
                        """, projectId, actor.id());
            }
            return taskRows("WHERE t.project_id = ? ORDER BY t.due_date, t.created_at", projectId);
        }
        if (role(actor) == UserRole.EMPLOYEE) {
            return taskRows("WHERE t.assignee_id = ? ORDER BY t.due_date, t.created_at", actor.id());
        }
        if (visibleProjects.isEmpty()) return List.of();
        String placeholders = String.join(",", java.util.Collections.nCopies(visibleProjects.size(), "?"));
        return taskRows("WHERE t.project_id IN (" + placeholders + ") ORDER BY t.due_date, t.created_at",
                visibleProjects.toArray());
    }

    @Transactional
    public ProjectResponses.Task createTask(TaskCreateRequest request, UserPrincipal actor) {
        requireProjectManager(request.projectId(), actor);
        if (!isProjectMember(request.projectId(), request.assigneeId())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "The assignee must be a member of this project");
        }
        String priority = request.priority().toUpperCase(Locale.ROOT);
        if (!List.of("LOW", "MEDIUM", "HIGH", "URGENT").contains(priority)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Task priority is invalid");
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO tasks
                    (id, project_id, assignee_id, created_by, title, priority, due_date, description)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, id, request.projectId(), request.assigneeId(), actor.id(), request.title().trim(),
                priority, request.dueDate(), request.description() == null ? "" : request.description().trim());
        if (!request.assigneeId().equals(actor.id())) {
            communication.notifyUser(request.assigneeId(), "TASK", "Task assigned", request.title().trim(), "/tasks");
        }
        return taskRows("WHERE t.id = ?", id).getFirst();
    }

    @Transactional
    public ProjectResponses.Task updateTaskStatus(String taskId, TaskStatusRequest request, UserPrincipal actor) {
        ProjectResponses.Task task = taskRows("WHERE t.id = ?", taskId).stream().findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Task not found"));
        requireProjectAccess(task.projectId(), actor);
        boolean manager = canManageProject(task.projectId(), actor);
        if (!manager && !task.assigneeId().equals(actor.id())) throw forbidden();
        String status = request.status().toUpperCase(Locale.ROOT);
        if (!List.of("PENDING", "IN_PROGRESS", "COMPLETED").contains(status)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Task status is invalid");
        }
        jdbc.update("UPDATE tasks SET status = ?, version = version + 1 WHERE id = ?", status, taskId);
        if (!task.assigneeId().equals(actor.id())) {
            communication.notifyUser(task.assigneeId(), "TASK", "Task updated", task.title(), "/tasks");
        }
        return taskRows("WHERE t.id = ?", taskId).getFirst();
    }

    @Transactional(readOnly = true)
    public List<ProjectResponses.Comment> comments(String taskId, UserPrincipal actor) {
        requireTaskAccess(taskId, actor);
        return jdbc.query("""
                SELECT c.id, c.author_id, u.display_name, c.body, c.created_at
                FROM task_comments c JOIN users u ON u.id = c.author_id
                WHERE c.task_id = ? ORDER BY c.created_at
                """, (rs, row) -> new ProjectResponses.Comment(
                rs.getString("id"), rs.getString("author_id"), rs.getString("display_name"),
                rs.getString("body"), instant(rs.getTimestamp("created_at"))
        ), taskId);
    }

    @Transactional
    public ProjectResponses.Comment addComment(String taskId, TaskCommentRequest request, UserPrincipal actor) {
        requireTaskAccess(taskId, actor);
        String id = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO task_comments (id, task_id, author_id, body) VALUES (?, ?, ?, ?)",
                id, taskId, actor.id(), request.body().trim());
        return comments(taskId, actor).stream().filter(comment -> comment.id().equals(id)).findFirst().orElseThrow();
    }

    @Transactional
    public ProjectResponses.DailyReport createReport(DailyReportRequest request, UserPrincipal actor) {
        requireProjectAccess(request.projectId(), actor);
        String reportUserId = request.userId() == null || request.userId().isBlank()
                ? actor.id()
                : request.userId();
        if (!isProjectMember(request.projectId(), reportUserId)) throw forbidden();
        if (!reportUserId.equals(actor.id()) && !canManageProject(request.projectId(), actor)) throw forbidden();
        if (exists("""
                SELECT EXISTS (SELECT 1 FROM daily_reports
                WHERE user_id = ? AND project_id = ? AND report_date = ?)
                """, reportUserId, request.projectId(), request.reportDate())) {
            throw new ApiException(HttpStatus.CONFLICT, "A daily report already exists for this project and date");
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO daily_reports
                    (id, project_id, user_id, created_by_id, report_date, work_done, hours, blockers, next_plan)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, id, request.projectId(), reportUserId, actor.id(), request.reportDate(), request.workDone().trim(),
                request.hours(), clean(request.blockers()), clean(request.nextPlan()));
        return reportRows("WHERE d.id = ?", id).getFirst();
    }

    @Transactional(readOnly = true)
    public List<ProjectResponses.DailyReport> reports(String projectId, UserPrincipal actor) {
        if (projectId != null) {
            requireProjectAccess(projectId, actor);
            if (role(actor) == UserRole.EMPLOYEE) {
                return reportRows("WHERE d.project_id = ? AND d.user_id = ? ORDER BY d.report_date DESC",
                        projectId, actor.id());
            }
            return reportRows("WHERE d.project_id = ? ORDER BY d.report_date DESC", projectId);
        }
        if (role(actor) == UserRole.EMPLOYEE) {
            return reportRows("WHERE d.user_id = ? ORDER BY d.report_date DESC", actor.id());
        }
        if (role(actor) == UserRole.ADMIN) {
            return reportRows("ORDER BY d.report_date DESC");
        }
        List<String> projectIds = visibleProjectIds(actor);
        if (projectIds.isEmpty()) return List.of();
        String placeholders = String.join(",", java.util.Collections.nCopies(projectIds.size(), "?"));
        return reportRows("WHERE d.project_id IN (" + placeholders + ") ORDER BY d.report_date DESC",
                projectIds.toArray());
    }

    @Transactional(readOnly = true)
    public List<ProjectFileResponse> projectFiles(String projectId, UserPrincipal actor) {
        requireProjectAccess(projectId, actor);
        return fileRows("WHERE f.project_id = ? AND f.task_id IS NULL AND f.daily_report_id IS NULL",
                projectId);
    }

    @Transactional
    public ProjectFileResponse uploadProjectFile(String projectId, MultipartFile file, UserPrincipal actor) {
        requireProjectAccess(projectId, actor);
        if (!canManageProject(projectId, actor)) throw forbidden();
        return saveFile(projectId, null, null, file, actor);
    }

    @Transactional(readOnly = true)
    public List<ProjectFileResponse> taskFiles(String taskId, UserPrincipal actor) {
        requireTaskAccess(taskId, actor);
        return fileRows("WHERE f.task_id = ?", taskId);
    }

    @Transactional
    public ProjectFileResponse uploadTaskFile(String taskId, MultipartFile file, UserPrincipal actor) {
        requireTaskAccess(taskId, actor);
        ProjectResponses.Task task = taskRows("WHERE t.id = ?", taskId).getFirst();
        if (!canManageProject(task.projectId(), actor) && !task.assigneeId().equals(actor.id())) throw forbidden();
        return saveFile(task.projectId(), taskId, null, file, actor);
    }

    @Transactional(readOnly = true)
    public List<ProjectFileResponse> reportFiles(String reportId, UserPrincipal actor) {
        String projectId = requireReportAccess(reportId, actor);
        return fileRows("WHERE f.daily_report_id = ?", reportId);
    }

    @Transactional
    public ProjectFileResponse uploadReportFile(String reportId, MultipartFile file, UserPrincipal actor) {
        String projectId = requireReportAccess(reportId, actor);
        String reportOwner = jdbc.query("SELECT user_id FROM daily_reports WHERE id = ?",
                rs -> rs.next() ? rs.getString(1) : null, reportId);
        if (!actor.id().equals(reportOwner)) throw forbidden();
        return saveFile(projectId, null, reportId, file, actor);
    }

    @Transactional(readOnly = true)
    public FileDownload downloadFile(String fileId, UserPrincipal actor) {
        FileMetadata metadata = jdbc.query("""
                SELECT f.project_id, f.task_id, f.daily_report_id, f.stored_filename,
                       f.original_filename, f.content_type
                FROM files f WHERE f.id = ?
                """, rs -> rs.next() ? new FileMetadata(
                rs.getString("project_id"), rs.getString("task_id"), rs.getString("daily_report_id"),
                rs.getString("stored_filename"), rs.getString("original_filename"), rs.getString("content_type")
        ) : null, fileId);
        if (metadata == null) throw new ApiException(HttpStatus.NOT_FOUND, "Project file not found");
        if (metadata.taskId() != null) requireTaskAccess(metadata.taskId(), actor);
        else if (metadata.dailyReportId() != null) requireReportAccess(metadata.dailyReportId(), actor);
        else requireProjectAccess(metadata.projectId(), actor);
        return new FileDownload(fileStorage.read(metadata.storedFilename()),
                metadata.originalFilename(), metadata.contentType());
    }

    private ProjectFileResponse saveFile(
            String projectId,
            String taskId,
            String reportId,
            MultipartFile file,
            UserPrincipal actor
    ) {
        PrivateAttachmentStorageService.StoredFile stored = fileStorage.store(file);
        registerRollbackCleanup(stored.storedName());
        String fileId = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO files
                    (id, project_id, task_id, daily_report_id, uploaded_by, stored_filename,
                     original_filename, content_type, file_size)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, fileId, projectId, taskId, reportId, actor.id(), stored.storedName(),
                stored.originalName(), stored.contentType(), stored.size());
        return fileRows("WHERE f.id = ?", fileId).getFirst();
    }

    private List<ProjectFileResponse> fileRows(String clause, Object... args) {
        return jdbc.query("""
                SELECT f.id, f.original_filename, f.content_type, f.file_size,
                       u.display_name, f.created_at,
                       CASE WHEN f.task_id IS NOT NULL THEN 'TASK'
                            WHEN f.daily_report_id IS NOT NULL THEN 'DAILY_REPORT' ELSE 'PROJECT' END AS target_type
                FROM files f JOIN users u ON u.id = f.uploaded_by
                """ + clause + " ORDER BY f.created_at DESC",
                (rs, row) -> new ProjectFileResponse(
                        rs.getString("id"), rs.getString("original_filename"), rs.getString("content_type"),
                        rs.getLong("file_size"), rs.getString("display_name"),
                        instant(rs.getTimestamp("created_at")), rs.getString("target_type")
                ), args);
    }

    private String requireReportAccess(String reportId, UserPrincipal actor) {
        ReportAccess report = jdbc.query("""
                SELECT project_id, user_id FROM daily_reports WHERE id = ?
                """, rs -> rs.next() ? new ReportAccess(rs.getString("project_id"), rs.getString("user_id")) : null,
                reportId);
        if (report == null) throw new ApiException(HttpStatus.NOT_FOUND, "Daily report not found");
        requireProjectAccess(report.projectId(), actor);
        if (role(actor) == UserRole.EMPLOYEE && !report.userId().equals(actor.id())) throw forbidden();
        return report.projectId();
    }

    private void registerRollbackCleanup(String storedName) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    try {
                        fileStorage.delete(storedName);
                    } catch (IOException exception) {
                        throw new IllegalStateException("Could not remove a project file after rollback", exception);
                    }
                }
            }
        });
    }

    private List<ProjectResponses.Task> taskRows(String clause, Object... args) {
        return jdbc.query("""
                SELECT t.id, t.project_id, p.name AS project_name, t.assignee_id, u.display_name AS assignee_name,
                       t.title, t.priority, t.due_date, t.description, t.status, t.created_at, t.updated_at
                FROM tasks t JOIN projects p ON p.id = t.project_id JOIN users u ON u.id = t.assignee_id
                """ + clause, (rs, row) -> new ProjectResponses.Task(
                rs.getString("id"), rs.getString("project_id"), rs.getString("project_name"),
                rs.getString("assignee_id"), rs.getString("assignee_name"), rs.getString("title"),
                rs.getString("priority"), rs.getDate("due_date") == null ? null : rs.getDate("due_date").toLocalDate(),
                rs.getString("description"), rs.getString("status"),
                instant(rs.getTimestamp("created_at")), instant(rs.getTimestamp("updated_at"))
        ), args);
    }

    private List<ProjectResponses.DailyReport> reportRows(String clause, Object... args) {
        return jdbc.query("""
                SELECT d.id, d.project_id, p.name AS project_name, d.user_id, u.display_name AS user_name,
                       d.created_by_id, creator.display_name AS created_by_name,
                       d.report_date, d.work_done, d.hours, d.blockers, d.next_plan, d.created_at
                FROM daily_reports d JOIN projects p ON p.id = d.project_id
                JOIN users u ON u.id = d.user_id JOIN users creator ON creator.id = d.created_by_id
                """ + clause, (rs, row) -> new ProjectResponses.DailyReport(
                rs.getString("id"), rs.getString("project_id"), rs.getString("project_name"),
                rs.getString("user_id"), rs.getString("user_name"), rs.getString("created_by_id"),
                rs.getString("created_by_name"), rs.getDate("report_date").toLocalDate(),
                rs.getString("work_done"), rs.getBigDecimal("hours"), rs.getString("blockers"),
                rs.getString("next_plan"), instant(rs.getTimestamp("created_at"))
        ), args);
    }

    private ProjectResponses.Project expandProject(ProjectBase base) {
        List<ProjectResponses.Member> members = jdbc.query("""
                SELECT u.id, u.display_name, u.role, pm.member_role
                FROM project_members pm JOIN users u ON u.id = pm.user_id
                WHERE pm.project_id = ? ORDER BY u.display_name
                """, (rs, row) -> new ProjectResponses.Member(
                rs.getString("id"), rs.getString("display_name"), rs.getString("role"),
                rs.getString("member_role")
        ), base.id());
        List<ProjectResponses.Module> modules = jdbc.query("""
                SELECT id, name, description, status FROM project_modules
                WHERE project_id = ? ORDER BY created_at
                """, (rs, row) -> new ProjectResponses.Module(
                rs.getString("id"), rs.getString("name"), rs.getString("description"), rs.getString("status")
        ), base.id());
        return new ProjectResponses.Project(base.id(), base.name(), base.client(), base.projectManagerId(),
                base.projectManagerName(), base.teamLeaderId(), base.teamLeaderName(), base.startDate(),
                base.endDate(), base.description(), base.requirements(), base.status(), base.taskCount(),
                base.completedTasks(), members, modules);
    }

    private List<String> visibleProjectIds(UserPrincipal actor) {
        return projects(actor).stream().map(ProjectResponses.Project::id).toList();
    }

    private void requireProjectAccess(String projectId, UserPrincipal actor) {
        if (role(actor) == UserRole.ADMIN) {
            if (!projectExists(projectId)) throw new ApiException(HttpStatus.NOT_FOUND, "Project not found");
            return;
        }
        if (role(actor) == UserRole.PROJECT_MANAGER
                || role(actor) == UserRole.TEAM_LEADER
                || role(actor) == UserRole.EMPLOYEE) {
            if (projects(actor).stream().noneMatch(project -> project.id().equals(projectId))) throw forbidden();
            return;
        }
        throw forbidden();
    }

    private void requireProjectManager(String projectId, UserPrincipal actor) {
        if (!canManageProject(projectId, actor)) throw forbidden();
    }

    private boolean canManageProject(String projectId, UserPrincipal actor) {
        if (role(actor) == UserRole.ADMIN) return projectExists(projectId);
        if (role(actor) == UserRole.PROJECT_MANAGER) {
            return exists("SELECT EXISTS (SELECT 1 FROM projects WHERE id=? AND project_manager_id=?)",
                    projectId, actor.id());
        }
        if (role(actor) == UserRole.TEAM_LEADER) {
            return exists("SELECT EXISTS (SELECT 1 FROM projects WHERE id=? AND team_leader_id=?)",
                    projectId, actor.id());
        }
        return false;
    }

    private boolean isProjectMember(String projectId, String userId) {
        return exists("SELECT EXISTS (SELECT 1 FROM project_members WHERE project_id=? AND user_id=?)",
                projectId, userId);
    }

    private void requireTaskAccess(String taskId, UserPrincipal actor) {
        ProjectResponses.Task task = taskRows("WHERE t.id = ?", taskId).stream().findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Task not found"));
        requireProjectAccess(task.projectId(), actor);
        if (role(actor) == UserRole.EMPLOYEE && !task.assigneeId().equals(actor.id())) throw forbidden();
    }

    private boolean projectExists(String id) {
        return exists("SELECT EXISTS (SELECT 1 FROM projects WHERE id=?)", id);
    }

    private boolean exists(String query, Object... args) {
        return Boolean.TRUE.equals(jdbc.queryForObject(query, Boolean.class, args));
    }

    private void requireActiveRole(String userId, UserRole expected) {
        String actual = jdbc.query("""
                SELECT role FROM users WHERE id = ? AND active = TRUE
                """, rs -> rs.next() ? rs.getString(1) : null, userId);
        if (actual == null) throw new ApiException(HttpStatus.BAD_REQUEST, "Project members must be active users");
        if (!actual.equals(expected.name())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Selected project lead must have role " + expected.name());
        }
    }

    private void requireActiveUser(String userId) {
        if (!exists("SELECT EXISTS (SELECT 1 FROM users WHERE id=? AND active=TRUE)", userId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Project members must be active users");
        }
    }

    private void addMember(String projectId, String userId, String memberRole) {
        jdbc.update("""
                INSERT INTO project_members (project_id, user_id, member_role) VALUES (?, ?, ?)
                ON DUPLICATE KEY UPDATE member_role = VALUES(member_role)
                """, projectId, userId, memberRole);
    }

    private UserRole role(UserPrincipal actor) {
        return UserRole.valueOf(actor.role());
    }

    private ApiException forbidden() {
        return new ApiException(HttpStatus.FORBIDDEN, "You are not authorised to access this project record");
    }

    private String clean(String value) {
        return value == null ? "" : value.trim();
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }

    private record ProjectBase(String id, String name, String client, String projectManagerId,
                               String projectManagerName, String teamLeaderId, String teamLeaderName,
                               java.time.LocalDate startDate, java.time.LocalDate endDate, String description,
                               String requirements, String status, long taskCount, long completedTasks) {
    }

    public record FileDownload(byte[] content, String filename, String contentType) {
    }

    private record FileMetadata(String projectId, String taskId, String dailyReportId, String storedFilename,
                                String originalFilename, String contentType) {
    }

    private record ReportAccess(String projectId, String userId) {
    }
}
