package com.canteen.order;

import org.junit.jupiter.api.Test;

import java.time.ZoneId;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;

class OrderApplicationTest {

    @Test
    void orderClockUsesCanteenBusinessTimeZone() {
        assertEquals(ZoneId.of("Asia/Shanghai"), new OrderApplication().orderClock("").getZone());
    }

    @Test
    void orderClockUsesTheConfiguredOffsetDateTime() {
        var clock = new OrderApplication().orderClock("2026-12-18T12:30:00+08:00");

        assertEquals(Instant.parse("2026-12-18T04:30:00Z"), clock.instant());
        assertEquals(ZoneId.of("Asia/Shanghai"), clock.getZone());
    }
}
