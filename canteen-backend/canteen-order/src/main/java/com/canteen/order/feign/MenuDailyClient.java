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

    @lombok.Data
    class DailyMenuInfo {
        private LocalDate bizDate;
        private LocalTime sellStart;
        private LocalTime sellEnd;
    }
}
