package com.canteen.menu.controller;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.DishCreateRequest;
import com.canteen.menu.dto.DishVO;
import com.canteen.menu.service.DishService;
import com.canteen.menu.service.InventoryService;
import com.canteen.menu.service.StockService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;

@RestController
@RequestMapping("/dishes")
@RequiredArgsConstructor
public class DishController {

    private final DishService dishService;
    private final InventoryService inventoryService;

    @GetMapping
    public Result<Page<DishVO>> listDishes(
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestParam(required = false) Long merchantId,
            @RequestParam(required = false) Integer onShelf,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        boolean staff = role != null && (role.equalsIgnoreCase("merchant") || role.equalsIgnoreCase("admin"));
        if ("merchant".equalsIgnoreCase(role) && authenticatedMerchantId == null) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        Long scopedMerchantId = "admin".equalsIgnoreCase(role) ? merchantId
                : staff ? authenticatedMerchantId : merchantId;
        return Result.success(dishService.listDishes(scopedMerchantId, onShelf, page, size));
    }

    @GetMapping("/analysis/{merchantId}")
    public Result<StockService.MerchantStockAnalysis> analyzeMerchant(
            @PathVariable long merchantId,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestParam(required = false) LocalDate date) {
        boolean ownsMerchant = "merchant".equalsIgnoreCase(role) && authenticatedMerchantId != null
                && authenticatedMerchantId == merchantId;
        if (!"admin".equalsIgnoreCase(role) && !ownsMerchant) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return Result.success(dishService.analyzeMerchant(merchantId, date == null ? LocalDate.now() : date));
    }

    @GetMapping("/{id}/stock")
    public Result<StockService.StockView> getStock(@PathVariable Long id) {
        return Result.success(dishService.getStockView(id));
    }

    @PutMapping("/{id}/stock")
    public Result<InventoryService.InventoryView> estimateStock(
            @PathVariable Long id,
            @RequestParam @Min(0) @Max(100000) int stockLeft,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestHeader(value = "X-User-Id", required = false) Long operatorId) {
        if (!"admin".equalsIgnoreCase(role) && !"merchant".equalsIgnoreCase(role)) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        if ("merchant".equalsIgnoreCase(role) && !inventoryService.belongsToMerchant(id, authenticatedMerchantId)) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        if (operatorId == null) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED, "缺少操作员身份");
        }
        return Result.success(inventoryService.setQuantity(id, stockLeft, operatorId, "Legacy stock adjustment"));
    }

    @GetMapping("/{id}")
    public Result<DishVO> getDish(@PathVariable Long id) {
        return Result.success(dishService.getDish(id));
    }

    @PostMapping
    public Result<DishVO> createDish(
            @Valid @RequestBody DishCreateRequest req,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId) {
        if (!"admin".equalsIgnoreCase(role)
                && (!"merchant".equalsIgnoreCase(role) || authenticatedMerchantId == null
                || !authenticatedMerchantId.equals(req.getMerchantId()))) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return Result.success(dishService.createDish(req));
    }

    @PutMapping("/{id}")
    public Result<DishVO> updateDish(
            @PathVariable Long id,
            @Valid @RequestBody DishCreateRequest req,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId) {
        requireDishAccess(id, role, authenticatedMerchantId);
        if ("merchant".equalsIgnoreCase(role) && !authenticatedMerchantId.equals(req.getMerchantId())) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return Result.success(dishService.updateDish(id, req));
    }

    @PutMapping("/{id}/on-shelf")
    public Result<Void> toggleShelf(
            @PathVariable Long id,
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId) {
        requireDishAccess(id, role, authenticatedMerchantId);
        dishService.toggleShelf(id);
        return Result.success();
    }

    private void requireDishAccess(Long dishId, String role, Long authenticatedMerchantId) {
        if ("admin".equalsIgnoreCase(role)) return;
        if (!"merchant".equalsIgnoreCase(role) || authenticatedMerchantId == null
                || !dishService.belongsToMerchant(dishId, authenticatedMerchantId)) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }
}
