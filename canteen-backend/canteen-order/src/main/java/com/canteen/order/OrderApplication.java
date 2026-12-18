package com.canteen.order;

import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cloud.client.discovery.EnableDiscoveryClient;
import org.springframework.cloud.openfeign.EnableFeignClients;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.context.annotation.Bean;
import org.springframework.beans.factory.annotation.Value;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;

@SpringBootApplication(scanBasePackages = "com.canteen")
@EnableDiscoveryClient
@EnableScheduling
@EnableFeignClients
@MapperScan("com.canteen.order.mapper")
public class OrderApplication {
    @Bean
    Clock orderClock(@Value("${canteen.business-time:}") String businessTime) {
        ZoneId zone = ZoneId.of("Asia/Shanghai");
        if (businessTime == null || businessTime.isBlank()) {
            return Clock.system(zone);
        }
        return Clock.fixed(OffsetDateTime.parse(businessTime).toInstant(), zone);
    }

    public static void main(String[] args) {
        SpringApplication.run(OrderApplication.class, args);
    }
}
