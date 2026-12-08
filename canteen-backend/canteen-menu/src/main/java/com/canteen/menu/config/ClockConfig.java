package com.canteen.menu.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;
import java.time.ZoneId;

@Configuration
public class ClockConfig {

    @Bean
    public Clock canteenClock() {
        return Clock.system(ZoneId.of("Asia/Shanghai"));
    }
}
