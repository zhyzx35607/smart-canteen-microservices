package com.canteen.order.controller;

import com.canteen.common.result.Result;
import com.canteen.order.dto.DishReviewPageVO;
import com.canteen.order.dto.DishReviewRequest;
import com.canteen.order.service.DishReviewService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/reviews")
@RequiredArgsConstructor
public class DishReviewController {

    private final DishReviewService dishReviewService;

    @GetMapping("/dishes/{dishId}")
    public Result<DishReviewPageVO> getDishReviews(
            @PathVariable long dishId,
            @RequestHeader(value = "X-User-Id", required = false) Long userId,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "5") int pageSize) {
        return Result.success(dishReviewService.getDishReviews(dishId, userId, page, pageSize));
    }

    @PostMapping("/orders/{orderId}/items/{orderItemId}")
    public Result<Void> createReview(@RequestHeader("X-User-Id") long userId,
                                     @PathVariable long orderId,
                                     @PathVariable long orderItemId,
                                     @Valid @RequestBody DishReviewRequest request) {
        dishReviewService.createReview(userId, orderId, orderItemId, request);
        return Result.success(null);
    }

    @PutMapping("/orders/{orderId}/items/{orderItemId}")
    public Result<Void> updateReview(@RequestHeader("X-User-Id") long userId,
                                     @PathVariable long orderId,
                                     @PathVariable long orderItemId,
                                     @Valid @RequestBody DishReviewRequest request) {
        dishReviewService.updateReview(userId, orderId, orderItemId, request);
        return Result.success(null);
    }

    @DeleteMapping("/orders/{orderId}/items/{orderItemId}")
    public Result<Void> deleteReview(@RequestHeader("X-User-Id") long userId,
                                     @PathVariable long orderId,
                                     @PathVariable long orderItemId) {
        dishReviewService.deleteReview(userId, orderId, orderItemId);
        return Result.success(null);
    }
}
