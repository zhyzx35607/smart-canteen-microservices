package com.canteen.menu.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.beans.factory.annotation.Value;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;

@Configuration
public class ClockConfig {

    @Bean
    public Clock canteenClock(@Value("${canteen.business-time:}") String businessTime) {
        ZoneId zone = ZoneId.of("Asia/Shanghai");
        if (businessTime == null || businessTime.isBlank()) {
            return Clock.system(zone);
        }
        return Clock.fixed(OffsetDateTime.parse(businessTime).toInstant(), zone);
    }
}
