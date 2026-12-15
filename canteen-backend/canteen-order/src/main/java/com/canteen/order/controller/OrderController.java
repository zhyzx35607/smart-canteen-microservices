package com.canteen.order.controller;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.order.dto.OrderVO;
import com.canteen.order.dto.PickupBoardEntryVO;
import com.canteen.order.dto.PickupWindowCapacityRequest;
import com.canteen.order.dto.PickupWindowsVO;
import com.canteen.order.dto.PlaceOrderRequest;
import com.canteen.order.dto.SubstituteOrderItemRequest;
import com.canteen.order.reorder.OrderAgainService;
import com.canteen.order.reorder.OrderAgainVO;
import com.canteen.order.service.OrderService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import org.springframework.format.annotation.DateTimeFormat;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

@RestController
@RequestMapping("/orders")
@RequiredArgsConstructor
public class OrderController {

    private final OrderService orderService;
    private final OrderAgainService orderAgainService;

    @GetMapping("/{id}/again")
    public Result<OrderAgainVO> previewOrderAgain(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                                  @PathVariable Long id,
                                                  @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
                                                  @RequestParam String pickupWindow) {
        return Result.success(orderAgainService.previewOrderAgain(userId, id, date, pickupWindow));
    }

    @GetMapping("/pickup-windows")
    public Result<PickupWindowsVO> pickupWindows(@RequestParam Long merchantId) {
        return Result.success(orderService.getPickupWindows(merchantId));
    }

    @GetMapping("/pickup-board")
    public Result<java.util.List<PickupBoardEntryVO>> pickupBoard(
            @RequestParam String counterId,
            @RequestParam(required = false) String pickupWindow) {
        return Result.success(orderService.getPickupBoard(counterId, pickupWindow));
    }

    @PutMapping("/pickup-windows")
    public Result<PickupWindowsVO> updatePickupWindowCapacity(
            @RequestHeader("X-User-Role") String role,
            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
            @RequestParam Long merchantId,
            @Valid @RequestBody PickupWindowCapacityRequest req) {
        requireMerchantRole(role, authenticatedMerchantId);
        requireMerchantScope(role, authenticatedMerchantId, merchantId);
        return Result.success(orderService.updatePickupWindowCapacity(merchantId, req.getPickupWindow(), req.getCapacity()));
    }

    @PostMapping
    public Result<OrderVO> placeOrder(@RequestHeader("X-User-Id") Long userId,
                                      @Valid @RequestBody PlaceOrderRequest req,
                                      @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return Result.success(orderService.placeOrder(userId, req, idempotencyKey));
    }

    @PutMapping("/{id}/pay")
    public Result<OrderVO> pay(@RequestHeader("X-User-Id") Long userId, @PathVariable Long id) {
        return Result.success(orderService.payOrder(id, userId));
    }

    @GetMapping("/{id}")
    public Result<OrderVO> getOrder(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                    @RequestHeader(value = "X-User-Role", required = false) String role,
                                    @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                    @PathVariable Long id) {
        OrderVO order = orderService.getOrderDetail(id);
        if ("merchant".equalsIgnoreCase(role)) {
            requireMerchantScope(role, merchantId, order.getMerchantId());
        } else if (!"admin".equalsIgnoreCase(role) && (userId == null || !userId.equals(order.getUserId()))) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.ORDER_NOT_FOUND);
        }
        return Result.success(order);
    }

    @GetMapping("/pickup-code/{code}")
    public Result<OrderVO> getPickupOrder(@RequestHeader("X-User-Role") String role,
                                         @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                         @PathVariable String code) {
        requireMerchantRole(role, merchantId);
        return Result.success(orderService.getPickupOrder(code, merchantId));
    }

    @PutMapping("/pickup-code/{code}/pickup")
    public Result<OrderVO> pickupOrder(@RequestHeader("X-User-Role") String role,
                                       @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                       @PathVariable String code) {
        requireMerchantRole(role, merchantId);
        return Result.success(orderService.pickupOrder(code, merchantId));
    }

    @GetMapping
    public Result<Page<OrderVO>> listOrders(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                            @RequestHeader(value = "X-User-Role", required = false) String role,
                                            @RequestHeader(value = "X-Merchant-Id", required = false) Long authenticatedMerchantId,
                                            @RequestParam(defaultValue = "1") int page,
                                            @RequestParam(defaultValue = "20") int size,
                                            @RequestParam(required = false) Long merchantId,
                                            @RequestParam(required = false) String status,
                                            @RequestParam(required = false) String startDate,
                                            @RequestParam(required = false) String endDate) {
        boolean staff = role != null && (role.equalsIgnoreCase("merchant") || role.equalsIgnoreCase("admin"));
        if ("merchant".equalsIgnoreCase(role)) {
            if (authenticatedMerchantId == null) {
                throw new com.canteen.common.exception.BusinessException(
                        com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
            }
            requireMerchantScope(role, authenticatedMerchantId, merchantId == null ? authenticatedMerchantId : merchantId);
            merchantId = authenticatedMerchantId;
        } else if (!"admin".equalsIgnoreCase(role) && userId == null) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
        }
        return Result.success(orderService.listOrders(staff ? null : userId, merchantId, page, size,
                status, parseOrderDate(startDate), parseOrderDate(endDate)));
    }

    private static LocalDate parseOrderDate(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            LocalDate date = LocalDate.parse(value);
            if (date.getYear() < 1 || date.getYear() > 9999) {
                throw new BusinessException(-1, "下单日期超出有效范围");
            }
            return date;
        } catch (DateTimeParseException ex) {
            throw new BusinessException(-1, "请输入有效的下单日期，格式为 YYYY-MM-DD");
        }
    }

    @PutMapping("/{id}/accept")
    public Result<OrderVO> acceptOrder(@RequestHeader("X-User-Role") String role,
                                       @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                       @PathVariable Long id) {
        requireMerchantRole(role, merchantId);
        return Result.success(orderService.acceptOrder(id, merchantId));
    }

    @PutMapping("/{id}/start")
    public Result<OrderVO> startPreparing(@RequestHeader("X-User-Role") String role,
                                           @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                           @PathVariable Long id) {
        requireMerchantRole(role, merchantId);
        return Result.success(orderService.startPreparing(id, merchantId));
    }

    @PutMapping("/{id}/ready")
    public Result<OrderVO> readyForPickup(@RequestHeader("X-User-Role") String role,
                                           @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                           @PathVariable Long id) {
        requireMerchantRole(role, merchantId);
        return Result.success(orderService.readyForPickup(id, merchantId));
    }

    @PutMapping("/{id}/substitute")
    public Result<OrderVO> substituteOrderItem(@RequestHeader("X-User-Role") String role,
                                               @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                               @PathVariable Long id,
                                               @Valid @RequestBody SubstituteOrderItemRequest req) {
        requireMerchantRole(role, merchantId);
        return Result.success(orderService.substituteOrderItem(id, merchantId, req));
    }

    @PutMapping("/{id}/cancel")
    public Result<OrderVO> cancelOrder(@RequestHeader("X-User-Id") Long userId,
                                       @RequestHeader(value = "X-User-Role", required = false) String role,
                                       @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                                       @PathVariable Long id,
                                       @RequestParam(defaultValue = "用户主动取消") String reason) {
        return Result.success(orderService.cancelOrder(id, reason, userId, role, merchantId));
    }

    private void requireMerchantRole(String role, Long merchantId) {
        if (!"merchant".equalsIgnoreCase(role) && !"admin".equalsIgnoreCase(role)) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
        }
        if ("merchant".equalsIgnoreCase(role) && merchantId == null) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
        }
    }

    private void requireMerchantScope(String role, Long authenticatedMerchantId, Long requestedMerchantId) {
        if ("merchant".equalsIgnoreCase(role)
                && (authenticatedMerchantId == null || !authenticatedMerchantId.equals(requestedMerchantId))) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
        }
    }
}
