package com.canteen.order;

import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cloud.client.discovery.EnableDiscoveryClient;
import org.springframework.cloud.openfeign.EnableFeignClients;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Profile;
import org.springframework.beans.factory.annotation.Value;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;

@SpringBootApplication(scanBasePackages = "com.canteen")
@EnableDiscoveryClient
@EnableScheduling
@EnableFeignClients
@MapperScan("com.canteen.order.mapper")
public class OrderApplication {
    @Bean
    @Profile("!smoke")
    Clock orderClock() {
        return Clock.system(ZoneId.of("Asia/Shanghai"));
    }

    @Bean
    @Profile("smoke")
    Clock smokeOrderClock(@Value("${canteen.clock.fixed-at}") LocalDateTime fixedAt) {
        ZoneId zone = ZoneId.of("Asia/Shanghai");
        return Clock.fixed(fixedAt.atZone(zone).toInstant(), zone);
    }

    public static void main(String[] args) {
        SpringApplication.run(OrderApplication.class, args);
    }
}
