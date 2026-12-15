package com.canteen.order.feign;

import com.canteen.common.result.Result;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.time.LocalDate;
import java.time.LocalTime;

@FeignClient(name = "menu-service", contextId = "menuDailyClient", path = "/daily")
public interface MenuDailyClient {

    @GetMapping
    Result<DailyMenuInfo> getTodayMenu(@RequestParam("merchantId") Long merchantId);

    @GetMapping("/availability")
    Result<DailyAvailabilityInfo> getAvailability(@RequestParam("merchantId") Long merchantId,
                                                  @RequestParam("date") LocalDate date,
                                                  @RequestParam("from") LocalTime from,
                                                  @RequestParam("until") LocalTime until);

    @lombok.Data
    class DailyMenuInfo {
        private LocalDate bizDate;
        private LocalTime sellStart;
        private LocalTime sellEnd;
    }

    @lombok.Data
    class DailyAvailabilityInfo {
        private Long merchantId;
        private String merchantName;
        private LocalDate date;
        private LocalTime from;
        private LocalTime until;
        private java.util.List<DailyAvailabilityItem> items;
    }

    @lombok.Data
    class DailyAvailabilityItem {
        private Long dishId;
        private String name;
        private Integer priceCents;
        private Integer stockLeft;
        private String status;
        private Boolean available;
    }
}
