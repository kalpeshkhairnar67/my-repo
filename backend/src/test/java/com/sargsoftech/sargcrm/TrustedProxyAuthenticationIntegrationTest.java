package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.dto.LoginRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.tomcat.remoteip.internal-proxies=^(?:127\\.0\\.0\\.1|::1|::ffff:127\\.0\\.0\\.1)$"
)
class TrustedProxyAuthenticationIntegrationTest {

    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void clearLoginEvents() {
        jdbcTemplate.update("DELETE FROM login_events");
    }

    @Test
    void usesForwardedAddressWhenPeerMatchesTrustedProxyAllowlist() {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-Forwarded-For", "203.0.113.77");
        ResponseEntity<String> failed = restTemplate.exchange(
                "/api/auth/login",
                HttpMethod.POST,
                new HttpEntity<>(new LoginRequest("trusted.proxy.user", "wrong-password"), headers),
                String.class
        );

        assertThat(failed.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        String recordedAddress = jdbcTemplate.queryForObject(
                "SELECT source_ip FROM login_events",
                String.class
        );
        assertThat(recordedAddress).isEqualTo("203.0.113.77");
    }
}
