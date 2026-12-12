package com.canteen.order.controller;

import com.canteen.common.result.Result;
import com.canteen.order.dto.GroupCartItemRequest;
import com.canteen.order.dto.GroupCartVO;
import com.canteen.order.dto.OrderVO;
import com.canteen.order.dto.CreateGroupCartRequest;
import com.canteen.order.dto.SubmitGroupCartRequest;
import com.canteen.order.service.GroupCartService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/group-carts")
@RequiredArgsConstructor
public class GroupCartController {

    private final GroupCartService groupCartService;

    @PostMapping
    public Result<GroupCartVO> create(@RequestHeader("X-User-Id") Long userId,
                                     @Valid @RequestBody CreateGroupCartRequest request) {
        return Result.success(groupCartService.create(userId, request.getMerchantId()));
    }

    @GetMapping("/{code}")
    public Result<GroupCartVO> get(@RequestHeader("X-User-Id") Long userId, @PathVariable String code) {
        return Result.success(groupCartService.get(code, userId));
    }

    @PostMapping("/{code}/join")
    public Result<GroupCartVO> join(@RequestHeader("X-User-Id") Long userId, @PathVariable String code) {
        return Result.success(groupCartService.join(code, userId));
    }

    @PostMapping("/{code}/leave")
    public Result<GroupCartVO> leave(@RequestHeader("X-User-Id") Long userId, @PathVariable String code) {
        return Result.success(groupCartService.leave(code, userId));
    }

    @PostMapping("/{code}/items")
    public Result<GroupCartVO> addItem(@RequestHeader("X-User-Id") Long userId,
                                       @PathVariable String code,
                                       @Valid @RequestBody GroupCartItemRequest request) {
        return Result.success(groupCartService.addItem(code, userId, request));
    }

    @PutMapping("/{code}/items/{itemId}")
    public Result<GroupCartVO> updateItem(@RequestHeader("X-User-Id") Long userId,
                                          @PathVariable String code,
                                          @PathVariable Long itemId,
                                          @Valid @RequestBody GroupCartItemRequest request) {
        return Result.success(groupCartService.updateItem(code, userId, itemId, request));
    }

    @GetMapping("/{code}/members/{targetUserId}/items")
    public Result<List<GroupCartVO.Item>> getMemberItems(@RequestHeader("X-User-Id") Long userId,
                                                          @PathVariable String code,
                                                          @PathVariable Long targetUserId) {
        return Result.success(groupCartService.getMemberItems(code, userId, targetUserId));
    }

    @PostMapping("/{code}/submit")
    public Result<OrderVO> submit(@RequestHeader("X-User-Id") Long userId,
                                  @PathVariable String code,
                                  @Valid @RequestBody SubmitGroupCartRequest request) {
        return Result.success(groupCartService.submit(code, userId, request.getPickupWindow()));
    }
}
