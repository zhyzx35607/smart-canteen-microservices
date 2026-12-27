package com.canteen.order;

import org.junit.jupiter.api.Test;

import java.time.ZoneId;
import java.time.LocalDateTime;

import static org.junit.jupiter.api.Assertions.assertEquals;

class OrderApplicationTest {

    @Test
    void orderClockUsesCanteenBusinessTimeZone() {
        assertEquals(ZoneId.of("Asia/Shanghai"), new OrderApplication().orderClock().getZone());
    }

    @Test
    void smokeClockUsesFixedCanteenBusinessTime() {
        LocalDateTime boundary = LocalDateTime.of(2026, 12, 8, 11, 0);
        var clock = new OrderApplication().smokeOrderClock(boundary);
        assertEquals(ZoneId.of("Asia/Shanghai"), clock.getZone());
        assertEquals(boundary, LocalDateTime.now(clock));
    }
}
