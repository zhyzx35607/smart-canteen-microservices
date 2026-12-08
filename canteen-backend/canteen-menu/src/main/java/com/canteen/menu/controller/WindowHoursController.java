package com.canteen.menu.controller;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.WindowHoursRequest;
import com.canteen.menu.dto.WindowHoursVO;
import com.canteen.menu.service.WindowHoursService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

@RestController
@RequiredArgsConstructor
public class WindowHoursController {

    private final WindowHoursService service;

    @GetMapping("/merchants/{merchantId}/window-hours")
    public Result<WindowHoursVO> getMerchantWindowHours(@PathVariable Long merchantId) {
        return Result.success(service.getStatus(merchantId));
    }

    @GetMapping("/window-hours")
    public Result<WindowHoursVO> getWindowHours(@RequestParam Long merchantId) {
        return Result.success(service.getStatus(merchantId));
    }

    @PutMapping("/merchants/{merchantId}/window-hours")
    public Result<WindowHoursVO> updateWindowHours(
            @PathVariable Long merchantId,
            @RequestBody WindowHoursRequest request,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId) {
        authorizeMerchant(merchantId, role, authenticatedMerchantId);
        return Result.success(service.save(merchantId, request));
    }

    private void authorizeMerchant(Long merchantId, String role, Long authenticatedMerchantId) {
        if ("admin".equalsIgnoreCase(role)) {
            return;
        }
        if (!"merchant".equalsIgnoreCase(role) || authenticatedMerchantId == null
                || !authenticatedMerchantId.equals(merchantId)) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }
}
