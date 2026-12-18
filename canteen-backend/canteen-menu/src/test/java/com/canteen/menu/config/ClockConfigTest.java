package com.canteen.menu.config;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.ZoneId;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class ClockConfigTest {

    @Test
    void configuredBusinessTimeCreatesFixedShanghaiClock() {
        var clock = new ClockConfig().canteenClock("2026-12-18T12:30:00+08:00");

        assertEquals(Instant.parse("2026-12-18T04:30:00Z"), clock.instant());
        assertEquals(ZoneId.of("Asia/Shanghai"), clock.getZone());
    }

    @Test
    void missingBusinessTimeUsesSystemShanghaiClock() {
        Instant before = Instant.now();
        var clock = new ClockConfig().canteenClock("");
        Instant now = clock.instant();
        Instant after = Instant.now();

        assertEquals(ZoneId.of("Asia/Shanghai"), clock.getZone());
        assertFalse(now.isBefore(before));
        assertFalse(now.isAfter(after));
    }
}
