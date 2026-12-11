package com.canteen.user.feign;

import com.canteen.common.result.Result;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

import java.time.LocalTime;

@FeignClient(name = "menu-service", contextId = "userFavoriteMenuInventoryClient", path = "/inventory")
public interface MenuInventoryClient {

    @GetMapping("/{dishId}")
    Result<InventoryInfo> getInventory(@PathVariable Long dishId);

    @lombok.Data
    class InventoryInfo {
        private Integer stockLeft;
        private Boolean soldOut;
        private Boolean available;
        private Boolean onTodayMenu;
        private LocalTime availabilityFrom;
        private LocalTime availabilityUntil;
    }
}
