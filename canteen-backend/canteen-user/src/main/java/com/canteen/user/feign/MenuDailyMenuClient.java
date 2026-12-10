package com.canteen.user.feign;

import com.canteen.common.result.Result;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.time.LocalTime;
import java.util.List;

@FeignClient(name = "menu-service", contextId = "userSavedMealDailyMenuClient", path = "/daily")
public interface MenuDailyMenuClient {

    @GetMapping
    Result<DailyMenuInfo> getTodayMenu(@RequestParam Long merchantId);

    @lombok.Data
    class DailyMenuInfo {
        private Long merchantId;
        private String merchantName;
        private List<MenuItemInfo> items;
    }

    @lombok.Data
    class MenuItemInfo {
        private Long dishId;
        private String dishName;
        private Integer priceCents;
        private Integer stockLeft;
        private Boolean soldOut;
        private Boolean available;
        private LocalTime availabilityFrom;
        private LocalTime availabilityUntil;
    }
}
