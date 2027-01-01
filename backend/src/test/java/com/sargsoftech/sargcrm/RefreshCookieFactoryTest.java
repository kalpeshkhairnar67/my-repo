package com.sargsoftech.sargcrm;

import com.sargsoftech.sargcrm.config.RefreshCookieFactory;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class RefreshCookieFactoryTest {

    @Test
    void productionCookieIsSecureHttpOnlyScopedAndSameSiteLax() {
        String cookie = new RefreshCookieFactory(true, 30).create("opaque-token").toString();

        assertThat(cookie)
                .contains("HttpOnly", "Secure", "SameSite=Lax", "Path=/api/auth", "Max-Age=2592000");
    }

    @Test
    void localHttpCookieCanDisableSecureWithoutWeakeningOtherAttributes() {
        String cookie = new RefreshCookieFactory(false, 1).create("opaque-token").toString();

        assertThat(cookie)
                .contains("HttpOnly", "SameSite=Lax", "Path=/api/auth", "Max-Age=86400")
                .doesNotContain("Secure");
    }
}
