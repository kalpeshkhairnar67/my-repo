package com.sargsoftech.sargcrm.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;

@Service
public class LoginAttemptService {

    private final JdbcTemplate jdbcTemplate;

    public LoginAttemptService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public boolean isThrottled(
            String identifierHash,
            String sourceIp,
            Instant since,
            int identifierLimit,
            int addressLimit
    ) {
        Timestamp cutoff = Timestamp.from(since);
        Long byIdentifier = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM login_events WHERE identifier_hash = ? AND source_ip = ? AND succeeded = FALSE AND occurred_at >= ?",
                Long.class,
                identifierHash,
                sourceIp,
                cutoff
        );
        Long byAddress = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM login_events WHERE source_ip = ? AND succeeded = FALSE AND occurred_at >= ?",
                Long.class,
                sourceIp,
                cutoff
        );
        return byIdentifier >= identifierLimit || byAddress >= addressLimit;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void record(String identifierHash, String sourceIp, String userId, boolean succeeded) {
        jdbcTemplate.update(
                "INSERT INTO login_events (identifier_hash, source_ip, user_id, succeeded) VALUES (?, ?, ?, ?)",
                identifierHash,
                sourceIp,
                userId,
                succeeded
        );
    }
}
