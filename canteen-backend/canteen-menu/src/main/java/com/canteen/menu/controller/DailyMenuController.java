package com.canteen.menu.controller;

import com.canteen.common.result.Result;
import com.canteen.menu.dto.DailyMenuPublishRequest;
import com.canteen.menu.dto.DailyMenuVO;
import com.canteen.menu.dto.DailyAvailabilityVO;
import com.canteen.menu.service.DailyMenuService;
import com.canteen.menu.service.WindowHoursService;
import com.canteen.menu.dto.WindowHoursVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalTime;

@RestController
@RequestMapping("/daily")
@RequiredArgsConstructor
public class DailyMenuController {

    private final DailyMenuService dailyMenuService;
    private final WindowHoursService windowHoursService;

    @PostMapping
    public Result<DailyMenuVO> publishMenu(@Valid @RequestBody DailyMenuPublishRequest req) {
        return Result.success(withOrderability(dailyMenuService.publishMenu(req)));
    }

    @GetMapping
    public Result<DailyMenuVO> getTodayMenu(
            @RequestParam(required = false) Long merchantId,
            @RequestParam(required = false) String dietaryTags,
            @RequestParam(required = false) String excludedAllergens,
            @RequestParam(defaultValue = "false") boolean includeUnknownAllergens) {
        return Result.success(withOrderability(dailyMenuService.getTodayMenu(merchantId, dietaryTags,
                excludedAllergens, includeUnknownAllergens)));
    }

    @GetMapping("/availability")
    public Result<DailyAvailabilityVO> getAvailability(
            @RequestParam Long merchantId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.TIME) LocalTime from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.TIME) LocalTime until) {
        if (!from.isBefore(until)) {
            throw new com.canteen.common.exception.BusinessException(-1, "查询开始时间必须早于结束时间");
        }
        return Result.success(dailyMenuService.getAvailability(merchantId, date, from, until));
    }

    @GetMapping("/{id}")
    public Result<DailyMenuVO> getMenuDetail(@PathVariable Long id) {
        return Result.success(withOrderability(dailyMenuService.getMenuDetail(id)));
    }

    private DailyMenuVO withOrderability(DailyMenuVO menu) {
        if (menu == null) {
            return null;
        }

        WindowHoursVO status = menu.getMerchantId() == null
                ? null : windowHoursService.getStatus(menu.getMerchantId());
        boolean acceptingOrders = status != null && "OPEN".equals(status.getStatus())
                && Boolean.TRUE.equals(status.getAcceptingOrders());
        menu.setOrderabilityStatus(status == null ? "UNAVAILABLE" : status.getStatus());
        menu.setAcceptingOrders(acceptingOrders);
        menu.setOrderabilityMessage(orderabilityMessage(status));
        menu.setNextMealAt(status == null ? null : status.getNextOpenAt());
        return menu;
    }

    private String orderabilityMessage(WindowHoursVO status) {
        if (status == null) {
            return "营业状态暂不可用";
        }
        if ("UNCONFIGURED".equals(status.getStatus())) {
            return "营业时段尚未配置，暂无法确认开餐时间";
        }
        if ("PAUSED".equals(status.getStatus())) {
            return "商家暂时停止接单";
        }
        if ("OPEN".equals(status.getStatus()) && Boolean.TRUE.equals(status.getAcceptingOrders())) {
            return "当前可以下单";
        }
        if ("CLOSED".equals(status.getStatus())) {
            return "当前不在营业时段";
        }
        return "当前暂不能下单";
    }
}
