package com.canteen.menu.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;

@Configuration
public class ClockConfig {

    private static final ZoneId CANTEEN_ZONE = ZoneId.of("Asia/Shanghai");

    @Bean
    @Profile("!smoke")
    public Clock canteenClock() {
        return Clock.system(CANTEEN_ZONE);
    }

    @Bean
    @Profile("smoke")
    public Clock canteenSmokeClock(@Value("${canteen.clock.fixed-at}") LocalDateTime fixedAt) {
        return Clock.fixed(fixedAt.atZone(CANTEEN_ZONE).toInstant(), CANTEEN_ZONE);
    }
}
