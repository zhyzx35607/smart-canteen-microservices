package com.canteen.menu.controller;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.canteen.common.result.Result;
import com.canteen.menu.dto.DishCreateRequest;
import com.canteen.menu.dto.DishVO;
import com.canteen.menu.service.DishService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/dishes")
@RequiredArgsConstructor
public class DishController {

    private final DishService dishService;

    @GetMapping
    public Result<Page<DishVO>> listDishes(
            @RequestHeader(value = "X-User-Role", required = false) String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestParam(required = false) Long merchantId,
            @RequestParam(required = false) Integer onShelf,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        boolean staff = role != null && (role.equalsIgnoreCase("merchant") || role.equalsIgnoreCase("admin"));
        Long scopedMerchantId = "admin".equalsIgnoreCase(role) ? merchantId
                : staff ? authenticatedMerchantId : merchantId;
        return Result.success(dishService.listDishes(scopedMerchantId, onShelf, page, size));
    }

    @GetMapping("/{id}/stock")
    public Result<com.canteen.menu.service.StockService.StockView> getStock(@PathVariable Long id) {
        return Result.success(dishService.getStockView(id));
    }

    @PutMapping("/{id}/stock")
    public Result<com.canteen.menu.service.StockService.StockView> estimateStock(
            @PathVariable Long id,
            @RequestParam @Min(0) @Max(100000) int stockLeft) {
        return Result.success(dishService.estimateStock(id, stockLeft));
    }

    @GetMapping("/{id}")
    public Result<DishVO> getDish(@PathVariable Long id) {
        return Result.success(dishService.getDish(id));
    }

    @PostMapping
    public Result<DishVO> createDish(@Valid @RequestBody DishCreateRequest req) {
        return Result.success(dishService.createDish(req));
    }

    @PutMapping("/{id}")
    public Result<DishVO> updateDish(@PathVariable Long id, @Valid @RequestBody DishCreateRequest req) {
        return Result.success(dishService.updateDish(id, req));
    }

    @PutMapping("/{id}/on-shelf")
    public Result<Void> toggleShelf(@PathVariable Long id) {
        dishService.toggleShelf(id);
        return Result.success();
    }
}
