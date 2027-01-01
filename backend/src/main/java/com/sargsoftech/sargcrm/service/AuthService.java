package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.AuthResponse;
import com.sargsoftech.sargcrm.dto.LoginRequest;
import com.sargsoftech.sargcrm.dto.PasswordChangeRequest;
import com.sargsoftech.sargcrm.dto.SetupRequest;
import com.sargsoftech.sargcrm.dto.UserResponse;
import com.sargsoftech.sargcrm.entity.RefreshToken;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.RefreshTokenRepository;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.JwtTokenService;
import com.sargsoftech.sargcrm.security.PasswordRules;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.HexFormat;

@Service
public class AuthService {

    private static final String INVALID_CREDENTIALS = "Invalid username or password";
    private final UserAccountRepository users;
    private final RefreshTokenRepository refreshTokens;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenService jwtTokenService;
    private final LoginAttemptService loginAttempts;
    private final AuditService auditService;
    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();
    private final String setupToken;
    private final int loginAttemptLimit;
    private final int loginIpAttemptLimit;
    private final Duration loginWindow;
    private final Duration refreshTokenDuration;
    private final String dummyPasswordHash;

    public AuthService(
            UserAccountRepository users,
            RefreshTokenRepository refreshTokens,
            PasswordEncoder passwordEncoder,
            JwtTokenService jwtTokenService,
            LoginAttemptService loginAttempts,
            AuditService auditService,
            JdbcTemplate jdbcTemplate,
            Clock clock,
            @Value("${app.setup-token}") String setupToken,
            @Value("${app.auth.login-attempt-limit}") int loginAttemptLimit,
            @Value("${app.auth.login-ip-attempt-limit}") int loginIpAttemptLimit,
            @Value("${app.auth.login-window-minutes}") long loginWindowMinutes,
            @Value("${app.auth.refresh-token-days}") long refreshTokenDays
    ) {
        this.users = users;
        this.refreshTokens = refreshTokens;
        this.passwordEncoder = passwordEncoder;
        this.jwtTokenService = jwtTokenService;
        this.loginAttempts = loginAttempts;
        this.auditService = auditService;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
        this.setupToken = setupToken;
        this.loginAttemptLimit = loginAttemptLimit;
        this.loginIpAttemptLimit = loginIpAttemptLimit;
        this.loginWindow = Duration.ofMinutes(loginWindowMinutes);
        this.refreshTokenDuration = Duration.ofDays(refreshTokenDays);
        this.dummyPasswordHash = passwordEncoder.encode("invalid-login-timing-placeholder");
    }

    @Transactional
    public AuthSession createFirstAdmin(SetupRequest request) {
        PasswordRules.requireBcryptCompatible(request.password());
        if (!constantTimeEquals(setupToken, request.setupToken())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Setup is not available");
        }

        Boolean initialized = jdbcTemplate.queryForObject(
                "SELECT initialized FROM setup_state WHERE id = 1 FOR UPDATE",
                Boolean.class
        );
        if (Boolean.TRUE.equals(initialized) || users.existsByRole(UserRole.ADMIN)) {
            throw new ApiException(HttpStatus.CONFLICT, "Initial setup is no longer available");
        }

        UserAccount admin = users.saveAndFlush(UserAccount.create(
                request.employeeId().trim(),
                request.username().trim(),
                request.email().trim().toLowerCase(Locale.ROOT),
                request.displayName().trim(),
                passwordEncoder.encode(request.password()),
                UserRole.ADMIN,
                false
        ));
        jdbcTemplate.update("UPDATE setup_state SET initialized = TRUE WHERE id = 1");
        auditService.record(admin.getId(), "INITIAL_ADMIN_CREATED", "user", admin.getId());
        return createSession(admin);
    }

    @Transactional
    public AuthSession login(LoginRequest request, String sourceIp) {
        String normalizedLogin = request.username().trim().toLowerCase(Locale.ROOT);
        String identifierHash = sha256(normalizedLogin);
        String address = sourceIp == null || sourceIp.isBlank() ? "unknown" : sourceIp;
        Instant now = clock.instant();

        if (loginAttempts.isThrottled(
                identifierHash, address, now.minus(loginWindow), loginAttemptLimit, loginIpAttemptLimit)) {
            loginAttempts.record(identifierHash, address, null, false);
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, INVALID_CREDENTIALS);
        }

        UserAccount user = users.findByUsernameIgnoreCaseOrEmailIgnoreCase(normalizedLogin, normalizedLogin).orElse(null);
        String hash = user == null ? dummyPasswordHash : user.getPasswordHash();
        boolean passwordMatches = PasswordRules.supportedByBcrypt(request.password())
                && passwordEncoder.matches(request.password(), hash);
        if (user == null || !passwordMatches || !user.isActive()) {
            loginAttempts.record(identifierHash, address, user == null ? null : user.getId(), false);
            throw new ApiException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
        }

        loginAttempts.record(identifierHash, address, user.getId(), true);
        return createSession(user);
    }

    @Transactional
    public AuthSession refresh(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            throw unauthorized();
        }

        RefreshToken current = refreshTokens.findForUpdate(sha256(rawToken)).orElseThrow(this::unauthorized);
        Instant now = clock.instant();
        if (current.getRevokedAt() != null || !current.getExpiresAt().isAfter(now) || !current.getUser().isActive()) {
            throw unauthorized();
        }

        String replacement = newRefreshToken();
        String replacementHash = sha256(replacement);
        current.revoke(now, replacementHash);
        refreshTokens.save(current);
        UserAccount user = current.getUser();
        refreshTokens.save(new RefreshToken(replacementHash, user, now.plus(refreshTokenDuration)));
        return new AuthSession(new AuthResponse(jwtTokenService.createAccessToken(user), UserResponse.from(user)), replacement);
    }

    @Transactional
    public void logout(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            return;
        }
        refreshTokens.findForUpdate(sha256(rawToken)).ifPresent(token -> {
            if (token.getRevokedAt() == null) {
                token.revoke(clock.instant(), null);
                refreshTokens.save(token);
            }
        });
    }

    @Transactional
    public void changePassword(UserPrincipal principal, PasswordChangeRequest request) {
        PasswordRules.requireBcryptCompatible(request.newPassword());
        UserAccount user = users.findById(principal.id()).orElseThrow(this::unauthorized);
        if (!passwordEncoder.matches(request.currentPassword(), user.getPasswordHash())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Current password is incorrect");
        }
        if (passwordEncoder.matches(request.newPassword(), user.getPasswordHash())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Choose a new password");
        }
        user.replacePassword(passwordEncoder.encode(request.newPassword()), false);
        refreshTokens.revokeAllActiveByUserId(user.getId(), clock.instant());
        users.save(user);
        auditService.record(user.getId(), "PASSWORD_CHANGED", "user", user.getId());
    }

    @Transactional(readOnly = true)
    public UserResponse currentUser(UserPrincipal principal) {
        return users.findById(principal.id())
                .filter(UserAccount::isActive)
                .map(UserResponse::from)
                .orElseThrow(this::unauthorized);
    }

    private AuthSession createSession(UserAccount user) {
        String rawToken = newRefreshToken();
        Instant now = clock.instant();
        refreshTokens.save(new RefreshToken(sha256(rawToken), user, now.plus(refreshTokenDuration)));
        return new AuthSession(
                new AuthResponse(jwtTokenService.createAccessToken(user), UserResponse.from(user)),
                rawToken
        );
    }

    private String newRefreshToken() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is required by the Java runtime", exception);
        }
    }

    private static boolean constantTimeEquals(String expected, String actual) {
        return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), actual.getBytes(StandardCharsets.UTF_8));
    }

    private ApiException unauthorized() {
        return new ApiException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }
}
