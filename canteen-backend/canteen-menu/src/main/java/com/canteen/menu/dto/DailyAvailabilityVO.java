package com.canteen.menu.dto;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

public record DailyAvailabilityVO(
        Long merchantId,
        String merchantName,
        LocalDate date,
        LocalTime from,
        LocalTime until,
        List<Item> items) {

    public record Item(
            Long dishId,
            String name,
            Integer priceCents,
            Integer stockLeft,
            String status,
            Boolean available,
            LocalDateTime updatedAt) {}
}
