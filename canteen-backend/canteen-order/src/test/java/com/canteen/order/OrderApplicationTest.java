package com.canteen.order;

import org.junit.jupiter.api.Test;

import java.time.ZoneId;

import static org.junit.jupiter.api.Assertions.assertEquals;

class OrderApplicationTest {

    @Test
    void orderClockUsesCanteenBusinessTimeZone() {
        assertEquals(ZoneId.of("Asia/Shanghai"), new OrderApplication().orderClock().getZone());
    }
}
