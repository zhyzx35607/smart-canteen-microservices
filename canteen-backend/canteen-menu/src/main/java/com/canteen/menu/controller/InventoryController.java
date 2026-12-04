package com.canteen.menu.controller;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.InventoryAvailabilityRequest;
import com.canteen.menu.dto.InventoryQuantityRequest;
import com.canteen.menu.dto.InventoryRestockRequest;
import com.canteen.menu.dto.InventorySoldOutRequest;
import com.canteen.menu.service.InventoryService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/inventory")
@RequiredArgsConstructor
public class InventoryController {

    private final InventoryService inventoryService;

    @GetMapping
    public Result<List<InventoryService.InventoryView>> list(
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestParam(required = false) Long merchantId,
            @RequestParam(defaultValue = "false") boolean lowStock) {
        Long scopedMerchantId;
        if ("merchant".equalsIgnoreCase(role)) {
            scopedMerchantId = requireMerchantId(authenticatedMerchantId);
        } else if ("admin".equalsIgnoreCase(role)) {
            scopedMerchantId = merchantId;
        } else {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return Result.success(inventoryService.list(scopedMerchantId, lowStock));
    }

    @GetMapping("/{dishId}")
    public Result<InventoryService.InventoryView> get(@PathVariable long dishId) {
        return Result.success(inventoryService.get(dishId));
    }

    @GetMapping("/{dishId}/history")
    public Result<InventoryService.HistoryView> history(
            @PathVariable long dishId,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId) {
        authorizeDish(dishId, role, authenticatedMerchantId);
        return Result.success(inventoryService.history(dishId));
    }

    @PutMapping("/{dishId}/quantity")
    public Result<InventoryService.InventoryView> setQuantity(
            @PathVariable long dishId, @Valid @RequestBody InventoryQuantityRequest request,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestHeader(value = "X-User-Id", required = false) Long operatorId) {
        authorizeDish(dishId, role, authenticatedMerchantId);
        requireOperator(operatorId);
        return Result.success(inventoryService.setQuantity(dishId, request.getStockLeft(), operatorId, request.getReason()));
    }

    @PostMapping("/{dishId}/restock")
    public Result<InventoryService.InventoryView> restock(
            @PathVariable long dishId, @Valid @RequestBody InventoryRestockRequest request,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestHeader(value = "X-User-Id", required = false) Long operatorId) {
        authorizeDish(dishId, role, authenticatedMerchantId);
        requireOperator(operatorId);
        return Result.success(inventoryService.restock(dishId, request.getQuantity(), operatorId, request.getReason()));
    }

    @PutMapping("/{dishId}/sold-out")
    public Result<InventoryService.InventoryView> soldOut(
            @PathVariable long dishId, @Valid @RequestBody InventorySoldOutRequest request,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestHeader(value = "X-User-Id", required = false) Long operatorId) {
        authorizeDish(dishId, role, authenticatedMerchantId);
        requireOperator(operatorId);
        return Result.success(inventoryService.setSoldOut(dishId, request.getSoldOut(), operatorId, request.getReason()));
    }

    @PutMapping("/{dishId}/availability")
    public Result<InventoryService.InventoryView> availability(
            @PathVariable long dishId, @Valid @RequestBody InventoryAvailabilityRequest request,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestHeader(value = "X-User-Id", required = false) Long operatorId) {
        authorizeDish(dishId, role, authenticatedMerchantId);
        requireOperator(operatorId);
        return Result.success(inventoryService.setAvailability(dishId, request.getAvailableFrom(),
                request.getAvailableUntil(), operatorId, request.getReason()));
    }

    private void authorizeDish(long dishId, String role, Long authenticatedMerchantId) {
        if ("admin".equalsIgnoreCase(role)) {
            return;
        }
        if (!"merchant".equalsIgnoreCase(role)
                || !inventoryService.belongsToMerchant(dishId, authenticatedMerchantId)) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }

    private static Long requireMerchantId(Long merchantId) {
        if (merchantId == null) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return merchantId;
    }

    private static void requireOperator(Long operatorId) {
        if (operatorId == null) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED, "缺少操作员身份");
        }
    }
}
