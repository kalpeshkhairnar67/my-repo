package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.dto.AuthResponse;
import com.sargsoftech.sargcrm.dto.LoginRequest;
import com.sargsoftech.sargcrm.dto.PasswordChangeRequest;
import com.sargsoftech.sargcrm.dto.SetupRequest;
import com.sargsoftech.sargcrm.dto.TemporaryPasswordResponse;
import com.sargsoftech.sargcrm.dto.UserCreateRequest;
import com.sargsoftech.sargcrm.dto.UserResponse;
import com.sargsoftech.sargcrm.dto.UserUpdateRequest;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.service.AuthService;
import com.sargsoftech.sargcrm.service.LoginAttemptService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AuthenticationIntegrationTest {

    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private AuthService authService;

    @Autowired
    private LoginAttemptService loginAttemptService;

    @Value("${app.setup-token}")
    private String setupToken;

    @BeforeEach
    void clearIdentityData() {
        jdbcTemplate.update("DELETE FROM audit_logs");
        jdbcTemplate.update("DELETE FROM login_events");
        jdbcTemplate.update("DELETE FROM refresh_tokens");
        jdbcTemplate.update("DELETE FROM password_reset_tokens");
        jdbcTemplate.update("DELETE FROM attendance_corrections");
        jdbcTemplate.update("DELETE FROM attendance_sessions");
        jdbcTemplate.update("DELETE FROM office_calendar_days");
        jdbcTemplate.update("DELETE FROM employee_profiles");
        jdbcTemplate.update("DELETE FROM conversation_members");
        jdbcTemplate.update("DELETE FROM notifications");
        jdbcTemplate.update("DELETE FROM users");
        jdbcTemplate.update("UPDATE setup_state SET initialized = FALSE WHERE id = 1");
    }

    @Test
    void firstAdminSetupIsTokenProtectedAndOneTime() {
        ResponseEntity<AuthResponse> rejected = restTemplate.postForEntity("/api/setup", setupRequest("wrong-token"), AuthResponse.class);
        assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        ResponseEntity<AuthResponse> created = restTemplate.postForEntity("/api/setup", setupRequest(setupToken), AuthResponse.class);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(created.getBody().user().role()).isEqualTo(UserRole.ADMIN);
        assertThat(created.getHeaders().getFirst(HttpHeaders.SET_COOKIE)).contains("HttpOnly");

        ResponseEntity<String> repeated = restTemplate.postForEntity("/api/setup", setupRequest(setupToken), String.class);
        assertThat(repeated.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    void loginUsesGenericFailuresAndEnforcesRolePermissions() {
        AuthResponse admin = setupAdmin();
        ResponseEntity<String> wrongPassword = restTemplate.postForEntity(
                "/api/auth/login",
                new LoginRequest("admin.user", "wrong-password"),
                String.class
        );
        assertThat(wrongPassword.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(wrongPassword.getBody()).contains("Invalid username or password");

        UserResponse employee = createUser(admin.accessToken(), "employee01", "employee@example.test", UserRole.EMPLOYEE);
        AuthResponse employeeLogin = login("employee01", "EmployeePassword123");
        assertThat(employeeLogin.user().id()).isEqualTo(employee.id());
        ResponseEntity<String> forbidden = restTemplate.exchange(
                "/api/users",
                HttpMethod.GET,
                authenticated(employeeLogin.accessToken()),
                String.class
        );
        assertThat(forbidden.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        ResponseEntity<UserResponse[]> allowed = restTemplate.exchange(
                "/api/users",
                HttpMethod.GET,
                authenticated(admin.accessToken()),
                UserResponse[].class
        );
        assertThat(allowed.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(allowed.getBody()).hasSize(2);
    }

    @Test
    void refreshCookieRotatesAndOldRefreshTokenCannotBeReused() {
        ResponseEntity<AuthResponse> firstLogin = restTemplate.postForEntity(
                "/api/setup",
                setupRequest(setupToken),
                AuthResponse.class
        );
        String oldCookie = cookieValue(firstLogin.getHeaders().getFirst(HttpHeaders.SET_COOKIE));

        ResponseEntity<AuthResponse> refreshed = restTemplate.exchange(
                "/api/auth/refresh",
                HttpMethod.POST,
                cookieRequest(oldCookie),
                AuthResponse.class
        );
        assertThat(refreshed.getStatusCode()).isEqualTo(HttpStatus.OK);
        String rotatedCookie = cookieValue(refreshed.getHeaders().getFirst(HttpHeaders.SET_COOKIE));
        assertThat(rotatedCookie).isNotEqualTo(oldCookie);

        ResponseEntity<String> replay = restTemplate.exchange(
                "/api/auth/refresh",
                HttpMethod.POST,
                cookieRequest(oldCookie),
                String.class
        );
        assertThat(replay.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

        ResponseEntity<AuthResponse> rotatedWorks = restTemplate.exchange(
                "/api/auth/refresh",
                HttpMethod.POST,
                cookieRequest(rotatedCookie),
                AuthResponse.class
        );
        assertThat(rotatedWorks.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void hrCanReadUsersButCannotCreateOrResetAccounts() {
        AuthResponse admin = setupAdmin();
        UserResponse hr = createUser(admin.accessToken(), "hr.user", "hr@example.test", UserRole.HR);
        AuthResponse hrLogin = login(hr.username(), "EmployeePassword123");
        assertThat(hrLogin.user().forcePasswordChange()).isTrue();
        hrLogin = changeTemporaryPasswordAndSignIn(hr.username(), hrLogin, "EmployeePassword123");

        ResponseEntity<UserResponse[]> readable = restTemplate.exchange(
                "/api/users",
                HttpMethod.GET,
                authenticated(hrLogin.accessToken()),
                UserResponse[].class
        );
        assertThat(readable.getStatusCode()).isEqualTo(HttpStatus.OK);

        ResponseEntity<String> createDenied = restTemplate.exchange(
                "/api/users",
                HttpMethod.POST,
                new HttpEntity<>(new UserCreateRequest(
                        "EMP-200",
                        "employee02",
                        "employee2@example.test",
                        "Second Employee",
                        "EmployeePassword123",
                        UserRole.EMPLOYEE
                ), authorizationHeaders(hrLogin.accessToken())),
                String.class
        );
        assertThat(createDenied.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        ResponseEntity<String> resetDenied = restTemplate.exchange(
                "/api/users/" + hr.id() + "/reset-password",
                HttpMethod.POST,
                authenticated(hrLogin.accessToken()),
                String.class
        );
        assertThat(resetDenied.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void hrCannotEditAdminAccountThroughTheUserManagementApi() {
        AuthResponse admin = setupAdmin();
        UserResponse hr = createUser(admin.accessToken(), "hr.profile", "hr.profile@example.test", UserRole.HR);
        AuthResponse hrLogin = changeTemporaryPasswordAndSignIn(
                hr.username(), login(hr.username(), "EmployeePassword123"), "EmployeePassword123");

        ResponseEntity<String> denied = restTemplate.exchange(
                "/api/users/" + admin.user().id(),
                HttpMethod.PUT,
                new HttpEntity<>(new UserUpdateRequest(
                        admin.user().employeeId(), admin.user().username(), admin.user().email(),
                        admin.user().displayName(), admin.user().role(), true
                ), authorizationHeaders(hrLogin.accessToken())),
                String.class
        );
        assertThat(denied.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void passwordResetForcesChangeAndRevokesExistingSessions() {
        AuthResponse admin = setupAdmin();
        UserResponse employee = createUser(admin.accessToken(), "employee01", "employee@example.test", UserRole.EMPLOYEE);
        AuthResponse oldSession = login(employee.username(), "EmployeePassword123");

        ResponseEntity<TemporaryPasswordResponse> reset = restTemplate.exchange(
                "/api/users/" + employee.id() + "/reset-password",
                HttpMethod.POST,
                authenticated(admin.accessToken()),
                TemporaryPasswordResponse.class
        );
        assertThat(reset.getStatusCode()).isEqualTo(HttpStatus.OK);
        String temporaryPassword = reset.getBody().temporaryPassword();

        ResponseEntity<String> revoked = restTemplate.exchange(
                "/api/auth/me",
                HttpMethod.GET,
                authenticated(oldSession.accessToken()),
                String.class
        );
        assertThat(revoked.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

        AuthResponse temporarySession = login(employee.username(), temporaryPassword);
        assertThat(temporarySession.user().forcePasswordChange()).isTrue();
        ResponseEntity<String> restricted = restTemplate.exchange(
                "/api/users",
                HttpMethod.GET,
                authenticated(temporarySession.accessToken()),
                String.class
        );
        assertThat(restricted.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        ResponseEntity<Void> changed = restTemplate.exchange(
                "/api/auth/password",
                HttpMethod.POST,
                new HttpEntity<>(
                        new PasswordChangeRequest(temporaryPassword, "EmployeePassword456"),
                        authorizationHeaders(temporarySession.accessToken())
                ),
                Void.class
        );
        assertThat(changed.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        AuthResponse finalSession = login(employee.username(), "EmployeePassword456");
        assertThat(finalSession.user().forcePasswordChange()).isFalse();
    }

    @Test
    void deactivationImmediatelyRevokesAccessAndBlocksLogin() {
        AuthResponse admin = setupAdmin();
        UserResponse employee = createUser(admin.accessToken(), "employee01", "employee@example.test", UserRole.EMPLOYEE);
        AuthResponse employeeSession = login(employee.username(), "EmployeePassword123");

        ResponseEntity<UserResponse> deactivated = restTemplate.exchange(
                "/api/users/" + employee.id(),
                HttpMethod.PUT,
                new HttpEntity<>(new UserUpdateRequest(
                        employee.employeeId(),
                        employee.username(),
                        employee.email(),
                        employee.displayName(),
                        employee.role(),
                        false
                ), authorizationHeaders(admin.accessToken())),
                UserResponse.class
        );
        assertThat(deactivated.getStatusCode()).isEqualTo(HttpStatus.OK);

        ResponseEntity<String> oldAccess = restTemplate.exchange(
                "/api/auth/me",
                HttpMethod.GET,
                authenticated(employeeSession.accessToken()),
                String.class
        );
        assertThat(oldAccess.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        ResponseEntity<String> blockedLogin = restTemplate.postForEntity(
                "/api/auth/login",
                new LoginRequest(employee.username(), "EmployeePassword123"),
                String.class
        );
        assertThat(blockedLogin.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void loginAttemptsAreThrottledWithTheSameGenericError() {
        for (int attempt = 0; attempt < 10; attempt++) {
            ResponseEntity<String> failed = restTemplate.postForEntity(
                    "/api/auth/login",
                    new LoginRequest("missing.user", "wrong-password"),
                    String.class
            );
            assertThat(failed.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        ResponseEntity<String> throttled = restTemplate.postForEntity(
                "/api/auth/login",
                new LoginRequest("missing.user", "wrong-password"),
                String.class
        );
        assertThat(throttled.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(throttled.getBody()).contains("Invalid username or password");
    }

    @Test
    void loginIgnoresForwardedAddressFromUntrustedPeer() {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-Forwarded-For", "203.0.113.77");
        ResponseEntity<String> failed = restTemplate.exchange(
                "/api/auth/login",
                HttpMethod.POST,
                new HttpEntity<>(new LoginRequest("spoofed.ip.user", "wrong-password"), headers),
                String.class
        );

        assertThat(failed.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        String recordedAddress = jdbcTemplate.queryForObject(
                "SELECT source_ip FROM login_events",
                String.class
        );
        assertThat(recordedAddress).isNotEqualTo("203.0.113.77");
    }

    @Test
    void loginThrottleIsScopedToBothAccountAndClientAddress() {
        LoginRequest failedLogin = new LoginRequest("multi.ip.user", "wrong-password");
        for (int attempt = 0; attempt < 10; attempt++) {
            assertThatThrownBy(() -> authService.login(failedLogin, "203.0.113.10"))
                    .isInstanceOfSatisfying(ApiException.class, exception ->
                            assertThat(exception.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
        }
        assertThatThrownBy(() -> authService.login(failedLogin, "203.0.113.10"))
                .isInstanceOfSatisfying(ApiException.class, exception ->
                        assertThat(exception.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        assertThatThrownBy(() -> authService.login(failedLogin, "203.0.113.11"))
                .isInstanceOfSatisfying(ApiException.class, exception ->
                        assertThat(exception.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
        assertThatThrownBy(() -> authService.login(
                new LoginRequest("different.user", "wrong-password"), "203.0.113.10"))
                .isInstanceOfSatisfying(ApiException.class, exception ->
                        assertThat(exception.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));

        for (int attempt = 0; attempt < 100; attempt++) {
            loginAttemptService.record("spray-" + attempt, "203.0.113.12", null, false);
        }
        Instant windowStart = Instant.now().minus(Duration.ofMinutes(15));
        assertThat(loginAttemptService.isThrottled(
                "new-account", "203.0.113.12", windowStart, 10, 100)).isTrue();
        assertThat(loginAttemptService.isThrottled(
                "new-account", "203.0.113.13", windowStart, 10, 100)).isFalse();
    }

    @Test
    void dashboardAcceptsHistoricalDateAndRejectsFutureDate() {
        AuthResponse admin = setupAdmin();
        ResponseEntity<String> historical = restTemplate.exchange(
                "/api/dashboard?date=2025-01-05",
                HttpMethod.GET,
                authenticated(admin.accessToken()),
                String.class
        );
        assertThat(historical.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(historical.getBody()).contains("\"date\":\"2025-01-05\"");

        ResponseEntity<String> future = restTemplate.exchange(
                "/api/dashboard?date=2999-01-01",
                HttpMethod.GET,
                authenticated(admin.accessToken()),
                String.class
        );
        assertThat(future.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void everyDefinedRoleCanSignInAndOnlyPeopleRolesCanBrowseUsers() {
        AuthResponse admin = setupAdmin();
        for (UserRole role : new UserRole[] {
                UserRole.HR,
                UserRole.PROJECT_MANAGER,
                UserRole.TEAM_LEADER,
                UserRole.EMPLOYEE
        }) {
            UserResponse user = createUser(
                    admin.accessToken(),
                    role.name().toLowerCase() + ".user",
                    role.name().toLowerCase() + "@example.test",
                    role
            );
            AuthResponse session = login(user.username(), "EmployeePassword123");
            session = changeTemporaryPasswordAndSignIn(user.username(), session, "EmployeePassword123");
            assertThat(session.user().role()).isEqualTo(role);
            assertThat(session.user().forcePasswordChange()).isFalse();
            ResponseEntity<String> usersResponse = restTemplate.exchange(
                    "/api/users",
                    HttpMethod.GET,
                    authenticated(session.accessToken()),
                    String.class
            );
            assertThat(usersResponse.getStatusCode()).isEqualTo(
                    role == UserRole.HR ? HttpStatus.OK : HttpStatus.FORBIDDEN
            );
            ResponseEntity<String> dashboard = restTemplate.exchange(
                    "/api/dashboard",
                    HttpMethod.GET,
                    authenticated(session.accessToken()),
                    String.class
            );
            assertThat(dashboard.getStatusCode()).isEqualTo(HttpStatus.OK);
            if (role != UserRole.HR) {
                assertThat(dashboard.getBody()).contains("\"team\":[]", "\"total\":0");
            }
        }
    }

    @Test
    void attendanceTeamAndExportAreRestrictedToAdminAndHr() {
        AuthResponse admin = setupAdmin();
        UserResponse employee = createUser(admin.accessToken(), "employee01", "employee@example.test", UserRole.EMPLOYEE);
        AuthResponse employeeSession = login(employee.username(), "EmployeePassword123");
        employeeSession = changeTemporaryPasswordAndSignIn(
                employee.username(), employeeSession, "EmployeePassword123");
        UserResponse hr = createUser(admin.accessToken(), "hr.user", "hr@example.test", UserRole.HR);
        AuthResponse hrSession = login(hr.username(), "EmployeePassword123");
        hrSession = changeTemporaryPasswordAndSignIn(hr.username(), hrSession, "EmployeePassword123");
        UserResponse projectManager = createUser(
                admin.accessToken(), "pm.user", "pm@example.test", UserRole.PROJECT_MANAGER);
        AuthResponse projectManagerSession = login(projectManager.username(), "EmployeePassword123");
        projectManagerSession = changeTemporaryPasswordAndSignIn(
                projectManager.username(), projectManagerSession, "EmployeePassword123");

        assertAttendanceWorkModeVisible(admin.accessToken());
        assertAttendanceWorkModeVisible(employeeSession.accessToken());
        assertAttendanceWorkModeVisible(hrSession.accessToken());
        assertAttendanceWorkModeVisible(projectManagerSession.accessToken());

        ResponseEntity<String> forbidden = restTemplate.exchange(
                "/api/attendance/team?date=2025-01-06",
                HttpMethod.GET,
                authenticated(employeeSession.accessToken()),
                String.class
        );
        ResponseEntity<String> forbiddenExport = restTemplate.exchange(
                "/api/attendance/team/export?date=2025-01-06",
                HttpMethod.GET,
                authenticated(employeeSession.accessToken()),
                String.class
        );
        ResponseEntity<String> allowed = restTemplate.exchange(
                "/api/attendance/team?date=2025-01-06",
                HttpMethod.GET,
                authenticated(admin.accessToken()),
                String.class
        );
        ResponseEntity<String> hrAllowed = restTemplate.exchange(
                "/api/attendance/team?date=2025-01-06",
                HttpMethod.GET,
                authenticated(hrSession.accessToken()),
                String.class
        );
        ResponseEntity<String> managerForbidden = restTemplate.exchange(
                "/api/attendance/team?date=2025-01-06",
                HttpMethod.GET,
                authenticated(projectManagerSession.accessToken()),
                String.class
        );

        assertThat(forbidden.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(forbiddenExport.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(allowed.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(hrAllowed.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(managerForbidden.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    private AuthResponse setupAdmin() {
        ResponseEntity<AuthResponse> response = restTemplate.postForEntity(
                "/api/setup",
                setupRequest(setupToken),
                AuthResponse.class
        );
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private void assertAttendanceWorkModeVisible(String accessToken) {
        HttpHeaders headers = authorizationHeaders(accessToken);
        headers.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> checkIn = restTemplate.exchange(
                "/api/attendance/check-in",
                HttpMethod.POST,
                new HttpEntity<>("{\"workMode\":\"WFH\"}", headers),
                String.class
        );
        ResponseEntity<String> summary = restTemplate.exchange(
                "/api/attendance/summary",
                HttpMethod.GET,
                authenticated(accessToken),
                String.class
        );

        assertThat(checkIn.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(checkIn.getBody()).contains("\"workMode\":\"WFH\"");
        assertThat(summary.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(summary.getBody()).contains("\"workMode\":\"WFH\"");
    }

    private UserResponse createUser(String adminToken, String username, String email, UserRole role) {
        String employeeId = "EMP-%03d".formatted(role.ordinal() + 100);
        ResponseEntity<UserResponse> response = restTemplate.exchange(
                "/api/users",
                HttpMethod.POST,
                new HttpEntity<>(new UserCreateRequest(
                        employeeId,
                        username,
                        email,
                        username,
                        "EmployeePassword123",
                        role
                ), authorizationHeaders(adminToken)),
                UserResponse.class
        );
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private AuthResponse login(String username, String password) {
        ResponseEntity<AuthResponse> response = restTemplate.postForEntity(
                "/api/auth/login",
                new LoginRequest(username, password),
                AuthResponse.class
        );
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private AuthResponse changeTemporaryPasswordAndSignIn(String username, AuthResponse temporarySession, String currentPassword) {
        ResponseEntity<Void> changed = restTemplate.exchange(
                "/api/auth/password",
                HttpMethod.POST,
                new HttpEntity<>(
                        new PasswordChangeRequest(currentPassword, "EmployeePassword456"),
                        authorizationHeaders(temporarySession.accessToken())
                ),
                Void.class
        );
        assertThat(changed.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        return login(username, "EmployeePassword456");
    }

    private SetupRequest setupRequest(String token) {
        return new SetupRequest(token, "ADMIN-001", "First Admin", "admin.user", "admin@example.test", "AdminPassword123");
    }

    private HttpEntity<Void> authenticated(String accessToken) {
        return new HttpEntity<>(authorizationHeaders(accessToken));
    }

    private HttpHeaders authorizationHeaders(String accessToken) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(accessToken);
        return headers;
    }

    private HttpEntity<Void> cookieRequest(String cookie) {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.COOKIE, cookie);
        return new HttpEntity<>(headers);
    }

    private String cookieValue(String setCookie) {
        return setCookie.substring(0, setCookie.indexOf(';'));
    }
}
