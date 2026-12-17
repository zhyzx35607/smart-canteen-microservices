package com.canteen.menu.controller;

import com.canteen.common.result.Result;
import com.canteen.common.exception.BusinessException;
import com.canteen.menu.dto.DailyMenuPublishRequest;
import com.canteen.menu.dto.DailyMenuVO;
import com.canteen.menu.dto.DailyAvailabilityVO;
import com.canteen.menu.service.DailyMenuService;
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

    @PostMapping
    public Result<DailyMenuVO> publishMenu(@Valid @RequestBody DailyMenuPublishRequest req) {
        return Result.success(dailyMenuService.publishMenu(req));
    }

    @GetMapping
    public Result<DailyMenuVO> getTodayMenu(
            @RequestParam(required = false) Long merchantId,
            @RequestParam(required = false) String dietaryTags,
            @RequestParam(required = false) String excludedAllergens,
            @RequestParam(defaultValue = "false") boolean includeUnknownAllergens,
            @RequestParam(required = false) Integer maxSpiceLevel) {
        if (maxSpiceLevel != null && (maxSpiceLevel < 0 || maxSpiceLevel > 3)) {
            throw new BusinessException(-1, "辣度上限必须介于0和3之间");
        }
        return Result.success(dailyMenuService.getTodayMenu(merchantId, dietaryTags, excludedAllergens,
                includeUnknownAllergens, maxSpiceLevel));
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
        return Result.success(dailyMenuService.getMenuDetail(id));
    }
}
