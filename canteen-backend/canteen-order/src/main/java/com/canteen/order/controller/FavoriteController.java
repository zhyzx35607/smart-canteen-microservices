package com.canteen.order.controller;

import com.canteen.common.result.Result;
import com.canteen.order.dto.FavoriteRequest;
import com.canteen.order.dto.FavoriteVO;
import com.canteen.order.service.OrderAgainService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/favorites")
@RequiredArgsConstructor
public class FavoriteController {

    private final OrderAgainService orderAgainService;

    @GetMapping
    public Result<List<FavoriteVO>> list(@RequestHeader(value = "X-User-Id", required = false) Long userId) {
        return Result.success(orderAgainService.listFavorites(userId));
    }

    @PutMapping("/{dishId}")
    public Result<FavoriteVO> add(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                  @PathVariable Long dishId,
                                  @Valid @RequestBody FavoriteRequest req) {
        return Result.success(orderAgainService.addFavorite(userId, dishId, req.getMerchantId()));
    }

    @DeleteMapping("/{dishId}")
    public Result<Void> remove(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                               @PathVariable Long dishId) {
        orderAgainService.removeFavorite(userId, dishId);
        return Result.success();
    }
}
