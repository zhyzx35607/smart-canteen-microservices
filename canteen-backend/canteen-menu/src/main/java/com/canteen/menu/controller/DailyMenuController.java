package com.canteen.menu.controller;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.DailyMenuPublishRequest;
import com.canteen.menu.dto.DailyMenuVO;
import com.canteen.menu.service.DailyMenuService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/daily")
@RequiredArgsConstructor
public class DailyMenuController {

    private final DailyMenuService dailyMenuService;

    @PostMapping
    public Result<DailyMenuVO> publishMenu(
            @Valid @RequestBody DailyMenuPublishRequest req,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId) {
        if (!"admin".equalsIgnoreCase(role)
                && (!"merchant".equalsIgnoreCase(role) || authenticatedMerchantId == null
                || !authenticatedMerchantId.equals(req.getMerchantId()))) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return Result.success(dailyMenuService.publishMenu(req));
    }

    @GetMapping
    public Result<DailyMenuVO> getTodayMenu(
            @RequestParam(required = false) Long merchantId,
            @RequestParam(required = false) String dietaryTags,
            @RequestParam(required = false) String excludedAllergens,
            @RequestParam(defaultValue = "false") boolean includeUnknownAllergens) {
        return Result.success(dailyMenuService.getTodayMenu(merchantId, dietaryTags, excludedAllergens,
                includeUnknownAllergens));
    }

    @GetMapping("/{id}")
    public Result<DailyMenuVO> getMenuDetail(@PathVariable Long id) {
        return Result.success(dailyMenuService.getMenuDetail(id));
    }
}
