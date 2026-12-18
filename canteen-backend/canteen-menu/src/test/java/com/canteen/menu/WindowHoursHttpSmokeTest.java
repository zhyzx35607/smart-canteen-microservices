package com.canteen.menu;

import com.canteen.menu.dto.WindowHoursRequest;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;

@SpringBootTest(classes = MenuApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "spring.cloud.bootstrap.enabled=false",
                "spring.cloud.nacos.config.enabled=false",
                "spring.cloud.nacos.discovery.enabled=false",
                "spring.cloud.discovery.enabled=false",
                "spring.cloud.sentinel.enabled=false",
                "spring.autoconfigure.exclude=org.redisson.spring.starter.RedissonAutoConfigurationV2,org.springframework.boot.autoconfigure.data.redis.RedisReactiveAutoConfiguration,org.springframework.boot.actuate.autoconfigure.data.redis.RedisReactiveHealthContributorAutoConfiguration",
                "spring.datasource.url=jdbc:h2:mem:window-hours-http;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
                "spring.datasource.driver-class-name=org.h2.Driver",
                "spring.datasource.username=sa",
                "spring.datasource.password=",
                "spring.sql.init.mode=always",
                "spring.sql.init.schema-locations=classpath:schema-window-hours-http-test.sql",
                "mybatis-plus.configuration.log-impl=org.apache.ibatis.logging.nologging.NoLoggingImpl",
                "jwt.secret=window-hours-test-secret-key-must-be-at-least-256-bits-long",
                "internal.token=window-hours-http-test"
        })
@Import(WindowHoursHttpSmokeTest.ClockTestConfiguration.class)
class WindowHoursHttpSmokeTest {

    private static final String ENDPOINT = "/merchants/7/window-hours";
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");

    @Autowired
    private TestRestTemplate http;

    @Autowired
    private JdbcTemplate database;

    @Autowired
    private MutableClock clock;

    @MockBean
    private RedissonClient redissonClient;

    @MockBean
    private RedisConnectionFactory redisConnectionFactory;

    @BeforeEach
    void resetDatabaseAndClock() {
        database.update("DELETE FROM merchant_window_pause");
        database.update("DELETE FROM merchant_window_period");
        database.update("DELETE FROM merchant");
        database.update("INSERT INTO merchant (id, name, counter_id) VALUES (7, '营业时间验收窗口', 'A07')");
        clock.setLocalDateTime("2026-12-08T10:00:00");
    }

    @Test
    void realHttpAndMappersRespectOpeningClosingGapsAndWeekends() {
        save(weekdayHours());
        assertEquals(10, database.queryForObject("SELECT COUNT(*) FROM merchant_window_period", Integer.class));

        JsonNode beforeOpening = expectStatusAt("2026-12-08T10:59:59", "CLOSED", false, "2026-12-08T11:00:00");
        assertEquals(10, beforeOpening.path("weeklyPeriods").size());
        assertEquals(2, beforeOpening.path("todayPeriods").size());
        assertEquals(LocalTime.of(11, 0), LocalTime.parse(beforeOpening.at("/todayPeriods/0/startTime").asText()));
        assertEquals(LocalTime.of(14, 0), LocalTime.parse(beforeOpening.at("/todayPeriods/0/endTime").asText()));
        assertEquals(LocalTime.of(17, 0), LocalTime.parse(beforeOpening.at("/todayPeriods/1/startTime").asText()));
        assertEquals(LocalTime.of(20, 0), LocalTime.parse(beforeOpening.at("/todayPeriods/1/endTime").asText()));

        expectStatusAt("2026-12-08T11:00:00", "OPEN", true, null);
        expectStatusAt("2026-12-08T12:30:00", "OPEN", true, null);
        expectStatusAt("2026-12-08T13:59:59", "OPEN", true, null);
        expectStatusAt("2026-12-08T14:00:00", "CLOSED", false, "2026-12-08T17:00:00");
        expectStatusAt("2026-12-08T15:00:00", "CLOSED", false, "2026-12-08T17:00:00");
        expectStatusAt("2026-12-08T17:00:00", "OPEN", true, null);
        expectStatusAt("2026-12-08T20:00:00", "CLOSED", false, "2026-12-09T11:00:00");
        expectStatusAt("2026-12-11T20:00:00", "CLOSED", false, "2026-12-14T11:00:00");
        JsonNode weekend = expectStatusAt("2026-12-12T12:00:00", "CLOSED", false, "2026-12-14T11:00:00");
        assertEquals(0, weekend.path("todayPeriods").size());
    }

    @Test
    void persistedPauseExpiresAtTheExactResumeBoundary() {
        clock.setLocalDateTime("2026-12-08T12:00:00");
        WindowHoursRequest request = weekdayHours();
        request.setPaused(true);
        request.setResumeAt(LocalDateTime.parse("2026-12-08T13:30:00"));
        request.setPauseReason("设备检修");
        assertEquals("PAUSED", save(request).path("status").asText());
        assertEquals(Boolean.TRUE, database.queryForObject(
                "SELECT paused FROM merchant_window_pause WHERE merchant_id = 7", Boolean.class));

        JsonNode paused = expectStatusAt("2026-12-08T13:29:59", "PAUSED", false, "2026-12-08T13:30:00");
        assertEquals("设备检修", paused.path("pauseReason").asText());
        assertEquals(request.getResumeAt(), LocalDateTime.parse(paused.path("resumeAt").asText()));

        JsonNode resumed = expectStatusAt("2026-12-08T13:30:00", "OPEN", true, null);
        assertFalse(resumed.hasNonNull("resumeAt"));
        assertFalse(resumed.hasNonNull("pauseReason"));
    }

    @Test
    void pauseEndingInTheLunchGapWaitsForDinner() {
        clock.setLocalDateTime("2026-12-08T12:00:00");
        WindowHoursRequest request = weekdayHours();
        request.setPaused(true);
        request.setResumeAt(LocalDateTime.parse("2026-12-08T15:00:00"));
        request.setPauseReason("设备检修");
        save(request);

        expectStatusAt("2026-12-08T14:59:59", "PAUSED", false, "2026-12-08T17:00:00");
        expectStatusAt("2026-12-08T15:00:00", "CLOSED", false, "2026-12-08T17:00:00");
        expectStatusAt("2026-12-08T17:00:00", "OPEN", true, null);
    }

    @Test
    void realHttpRejectsCrossMidnightEqualAndOverlappingPeriodsWithoutReplacingSavedHours() {
        save(weekdayHours());
        JsonNode expectedWeeklyPeriods = expectStatusAt("2026-12-08T12:00:00", "OPEN", true, null)
                .path("weeklyPeriods");

        int caseNumber = 1;
        for (List<WindowHoursRequest.Period> invalidPeriods : List.of(
                List.of(period(2, "22:00", "02:00")),
                List.of(period(2, "11:00", "11:00")),
                List.of(period(2, "11:00", "14:00"), period(2, "13:00", "15:00")))) {
            WindowHoursRequest request = weekdayHours();
            request.setWeeklyPeriods(invalidPeriods);
            ResponseEntity<JsonNode> response = update(request);
            assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
            assertNotNull(response.getBody());
            assertEquals(40020, response.getBody().path("code").asInt());
            JsonNode saved = expectStatusAt("2026-12-08T12:00:00", "OPEN", true, null);
            assertEquals(expectedWeeklyPeriods, saved.path("weeklyPeriods"));
            assertEquals(10, database.queryForObject("SELECT COUNT(*) FROM merchant_window_period", Integer.class));
            System.out.printf("WINDOW_HOURS_HTTP_REJECT case=%d code=%d preservedWeeklyPeriods=%d%n",
                    caseNumber++, response.getBody().path("code").asInt(), saved.path("weeklyPeriods").size());
        }
    }

    private JsonNode expectStatusAt(String localDateTime, String status, boolean acceptingOrders, String nextOpenAt) {
        clock.setLocalDateTime(localDateTime);
        ResponseEntity<JsonNode> response = http.getForEntity(ENDPOINT, JsonNode.class);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(0, response.getBody().path("code").asInt());
        JsonNode actual = response.getBody().path("data");
        assertEquals(status, actual.path("status").asText(), localDateTime);
        assertEquals(acceptingOrders, actual.path("acceptingOrders").asBoolean(), localDateTime);
        if (nextOpenAt == null) {
            assertFalse(actual.hasNonNull("nextOpenAt"), localDateTime);
        } else {
            assertEquals(LocalDateTime.parse(nextOpenAt), LocalDateTime.parse(actual.path("nextOpenAt").asText()),
                    localDateTime);
        }
        System.out.printf("WINDOW_HOURS_HTTP_PASS local=%s status=%s acceptingOrders=%s nextOpenAt=%s%n",
                localDateTime, actual.path("status").asText(), actual.path("acceptingOrders").asBoolean(),
                actual.hasNonNull("nextOpenAt") ? actual.path("nextOpenAt").asText() : "null");
        return actual;
    }

    private JsonNode save(WindowHoursRequest request) {
        ResponseEntity<JsonNode> response = update(request);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(0, response.getBody().path("code").asInt());
        return response.getBody().path("data");
    }

    private ResponseEntity<JsonNode> update(WindowHoursRequest request) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-User-Role", "merchant");
        headers.set("X-Merchant-Id", "7");
        return http.exchange(ENDPOINT, HttpMethod.PUT, new HttpEntity<>(request, headers), JsonNode.class);
    }

    private static WindowHoursRequest weekdayHours() {
        List<WindowHoursRequest.Period> periods = new ArrayList<>();
        for (int weekday = 1; weekday <= 5; weekday++) {
            periods.add(period(weekday, "11:00", "14:00"));
            periods.add(period(weekday, "17:00", "20:00"));
        }
        WindowHoursRequest request = new WindowHoursRequest();
        request.setWeeklyPeriods(periods);
        request.setPaused(false);
        return request;
    }

    private static WindowHoursRequest.Period period(int weekday, String openTime, String closeTime) {
        WindowHoursRequest.Period period = new WindowHoursRequest.Period();
        period.setDayOfWeek(weekday);
        period.setOpenTime(LocalTime.parse(openTime));
        period.setCloseTime(LocalTime.parse(closeTime));
        return period;
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class ClockTestConfiguration {

        @Bean
        @Primary
        MutableClock smokeClock() {
            return new MutableClock(ZONE, new AtomicReference<>(Instant.parse("2026-12-08T02:00:00Z")));
        }
    }

    static final class MutableClock extends Clock {

        private final ZoneId zone;
        private final AtomicReference<Instant> currentInstant;

        private MutableClock(ZoneId zone, AtomicReference<Instant> currentInstant) {
            this.zone = zone;
            this.currentInstant = currentInstant;
        }

        void setLocalDateTime(String localDateTime) {
            currentInstant.set(LocalDateTime.parse(localDateTime).atZone(zone).toInstant());
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId requestedZone) {
            return new MutableClock(requestedZone, currentInstant);
        }

        @Override
        public Instant instant() {
            return currentInstant.get();
        }
    }
}
