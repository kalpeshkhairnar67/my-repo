package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.dto.ComplaintDecisionRequest;
import com.sargsoftech.sargcrm.dto.ComplaintRequest;
import com.sargsoftech.sargcrm.dto.HiringCandidateRequest;
import com.sargsoftech.sargcrm.dto.HiringStatusRequest;
import com.sargsoftech.sargcrm.dto.OnboardingItemStatusRequest;
import com.sargsoftech.sargcrm.dto.OnboardingRequest;
import com.sargsoftech.sargcrm.dto.PerformanceReviewRequest;
import com.sargsoftech.sargcrm.dto.ProjectRequest;
import com.sargsoftech.sargcrm.dto.TaskCreateRequest;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import com.sargsoftech.sargcrm.service.PeopleOperationsService;
import com.sargsoftech.sargcrm.service.PrivateAttachmentStorageService;
import com.sargsoftech.sargcrm.service.ProjectService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
class PeopleOperationsIntegrationTest {

    @Autowired
    private PeopleOperationsService people;

    @Autowired
    private ProjectService projects;

    @Autowired
    private UserAccountRepository users;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PrivateAttachmentStorageService fileStorage;

    private UserAccount admin;
    private UserAccount hr;
    private UserAccount manager;
    private UserAccount leader;
    private UserAccount employee;
    private UserAccount outsider;
    private UserPrincipal adminPrincipal;
    private UserPrincipal hrPrincipal;
    private UserPrincipal managerPrincipal;
    private UserPrincipal employeePrincipal;
    private UserPrincipal outsiderPrincipal;
    private String projectId;

    @BeforeEach
    void setUp() {
        admin = createUser(UserRole.ADMIN);
        hr = createUser(UserRole.HR);
        manager = createUser(UserRole.PROJECT_MANAGER);
        leader = createUser(UserRole.TEAM_LEADER);
        employee = createUser(UserRole.EMPLOYEE);
        outsider = createUser(UserRole.EMPLOYEE);
        adminPrincipal = UserPrincipal.from(admin);
        hrPrincipal = UserPrincipal.from(hr);
        managerPrincipal = UserPrincipal.from(manager);
        employeePrincipal = UserPrincipal.from(employee);
        outsiderPrincipal = UserPrincipal.from(outsider);
        projectId = projects.createProject(new ProjectRequest(
                "People scope", "Example", manager.getId(), leader.getId(),
                LocalDate.parse("2026-01-01"), null, "Scoped project", "Requirements",
                List.of(employee.getId()), List.of()
        ), managerPrincipal).id();
    }

    @AfterEach
    void cleanUp() throws IOException {
        Object[] ids = userIds();
        jdbc.update("DELETE FROM notifications WHERE user_id IN (?, ?, ?, ?, ?, ?)", ids);
        List<String> storedFiles = jdbc.queryForList("""
                SELECT stored_filename FROM hr_files WHERE uploaded_by IN (?, ?, ?, ?, ?, ?)
                """, String.class, ids);
        for (String name : storedFiles) fileStorage.delete(name);
        jdbc.update("DELETE FROM hr_files WHERE uploaded_by IN (?, ?, ?, ?, ?, ?)", ids);
        jdbc.update("""
                DELETE FROM onboarding_items WHERE onboarding_id IN
                    (SELECT id FROM employee_onboardings WHERE user_id IN (?, ?, ?, ?, ?, ?))
                """, ids);
        jdbc.update("DELETE FROM employee_onboardings WHERE user_id IN (?, ?, ?, ?, ?, ?)", ids);
        jdbc.update("DELETE FROM hiring_candidates WHERE created_by IN (?, ?, ?, ?, ?, ?)", ids);
        jdbc.update("""
                DELETE FROM performance_reviews WHERE employee_id IN (?, ?, ?, ?, ?, ?)
                    OR reviewer_id IN (?, ?, ?, ?, ?, ?)
                """, concat(ids, ids));
        jdbc.update("DELETE FROM complaints WHERE submitter_id IN (?, ?, ?, ?, ?, ?)", ids);
        jdbc.update("""
                DELETE FROM task_comments WHERE task_id IN
                    (SELECT id FROM tasks WHERE project_id = ?)
                """, projectId);
        jdbc.update("DELETE FROM tasks WHERE project_id = ?", projectId);
        jdbc.update("DELETE FROM project_modules WHERE project_id = ?", projectId);
        jdbc.update("DELETE FROM project_members WHERE project_id = ?", projectId);
        jdbc.update("DELETE FROM projects WHERE id = ?", projectId);
        users.deleteAllById(List.of(admin.getId(), hr.getId(), manager.getId(), leader.getId(),
                employee.getId(), outsider.getId()));
    }

    @Test
    void complaintsKeepAnonymousSubmittersPrivateAndOnlyHrCanResolve() {
        var complaint = people.submitComplaint(new ComplaintRequest(
                "Workplace", "Private concern", "Please review this concern", "HIGH", true
        ), employeePrincipal);

        assertThat(complaint.submitterName()).isNull();
        assertThat(people.complaints(employeePrincipal)).extracting("id").contains(complaint.id());
        assertThat(people.complaints(outsiderPrincipal)).isEmpty();
        assertThat(people.complaints(hrPrincipal)).anySatisfy(record -> {
            assertThat(record.id()).isEqualTo(complaint.id());
            assertThat(record.submitterName()).isNull();
        });
        assertThatThrownBy(() -> people.decideComplaint(complaint.id(),
                new ComplaintDecisionRequest("CLOSED", "Resolved"), outsiderPrincipal))
                .isInstanceOf(ApiException.class);

        var resolved = people.decideComplaint(complaint.id(),
                new ComplaintDecisionRequest("RESOLVED", "Reviewed by HR"), hrPrincipal);
        assertThat(resolved.status()).isEqualTo("RESOLVED");
        assertThat(resolved.resolution()).isEqualTo("Reviewed by HR");
    }

    @Test
    void adminCanReviewAndResolveEmployeeComplaints() {
        var complaint = people.submitComplaint(new ComplaintRequest(
                "Workplace", "Admin review", "Please review this concern", "MEDIUM", false
        ), employeePrincipal);

        assertThat(people.complaints(adminPrincipal))
                .extracting("id")
                .contains(complaint.id());

        var resolved = people.decideComplaint(complaint.id(),
                new ComplaintDecisionRequest("RESOLVED", "Reviewed by Admin"), adminPrincipal);
        assertThat(resolved.status()).isEqualTo("RESOLVED");
        assertThat(resolved.resolution()).isEqualTo("Reviewed by Admin");
    }

    @Test
    void performanceReviewsAreLimitedToSelfOrManagedProjectScope() {
        var task = projects.createTask(new TaskCreateRequest(projectId, employee.getId(),
                "Scoped task", "MEDIUM", LocalDate.parse("2026-02-01"), ""), managerPrincipal);
        assertThat(people.performance(employeePrincipal)).extracting("userId").contains(employee.getId());
        assertThatThrownBy(() -> people.performance(outsider.getId(), employeePrincipal))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> people.addPerformanceReview(outsider.getId(),
                new PerformanceReviewRequest(5, "No shared project"), managerPrincipal))
                .isInstanceOf(ApiException.class);

        var reviewed = people.addPerformanceReview(employee.getId(),
                new PerformanceReviewRequest(4, "Strong delivery"), managerPrincipal);
        assertThat(reviewed.taskCount()).isEqualTo(1);
        assertThat(reviewed.reviews()).extracting("rating").containsExactly(4);
        projects.updateTaskStatus(task.id(), new com.sargsoftech.sargcrm.dto.TaskStatusRequest("COMPLETED"),
                employeePrincipal);
        assertThat(people.performance(employee.getId(), hrPrincipal).completedTasks()).isEqualTo(1);
    }

    @Test
    void hiringAndOnboardingFilesStayPrivateAndChecklistsTrackCompletion() {
        var candidate = people.createCandidate(new HiringCandidateRequest(
                "Candidate Example", "candidate@example.test", "5550100", "Engineer",
                new BigDecimal("2.5"), "Java, SQL", "Referral"
        ), hrPrincipal);
        assertThatThrownBy(() -> people.candidates(employeePrincipal)).isInstanceOf(ApiException.class);
        candidate = people.updateCandidateStatus(candidate.id(), new HiringStatusRequest("INTERVIEW"), hrPrincipal);
        assertThat(candidate.status()).isEqualTo("INTERVIEW");
        var candidateFile = people.uploadCandidateFile(candidate.id(), pdf("resume.pdf"), hrPrincipal);
        assertThat(people.candidateFiles(candidate.id(), hrPrincipal)).extracting("id").contains(candidateFile.id());
        assertThatThrownBy(() -> people.downloadHrFile(candidateFile.id(), employeePrincipal))
                .isInstanceOf(ApiException.class);

        var onboarding = people.createOnboarding(new OnboardingRequest(
                employee.getId(), LocalDate.parse("2026-02-01"), List.of("Welcome", "Accounts")
        ), hrPrincipal);
        assertThat(people.onboardings(employeePrincipal)).extracting("id").containsExactly(onboarding.id());
        var completed = people.updateOnboardingItem(onboarding.id(), onboarding.items().getFirst().id(),
                new OnboardingItemStatusRequest(true), employeePrincipal);
        assertThat(completed.status()).isEqualTo("IN_PROGRESS");
        completed = people.updateOnboardingItem(onboarding.id(), onboarding.items().get(1).id(),
                new OnboardingItemStatusRequest(true), employeePrincipal);
        assertThat(completed.status()).isEqualTo("COMPLETED");
        var onboardingFile = people.uploadOnboardingFile(onboarding.id(), pdf("identity.pdf"), employeePrincipal);
        assertThat(people.downloadHrFile(onboardingFile.id(), employeePrincipal).content())
                .startsWith("%PDF-1.6".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertThatThrownBy(() -> people.downloadHrFile(onboardingFile.id(), outsiderPrincipal))
                .isInstanceOf(ApiException.class);
    }

    private UserAccount createUser(UserRole role) {
        String unique = UUID.randomUUID().toString();
        return users.saveAndFlush(UserAccount.create("HR-" + unique.substring(0, 8),
                "people-" + unique, "people-" + unique + "@example.test",
                "People " + role.name(), "not-used-by-this-test", role, false));
    }

    private Object[] userIds() {
        return new Object[]{admin.getId(), hr.getId(), manager.getId(), leader.getId(), employee.getId(), outsider.getId()};
    }

    private Object[] concat(Object[] first, Object[] second) {
        Object[] result = java.util.Arrays.copyOf(first, first.length + second.length);
        System.arraycopy(second, 0, result, first.length, second.length);
        return result;
    }

    private MockMultipartFile pdf(String name) {
        return new MockMultipartFile("file", name, "application/pdf",
                "%PDF-1.6\nprivate HR document".getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}
