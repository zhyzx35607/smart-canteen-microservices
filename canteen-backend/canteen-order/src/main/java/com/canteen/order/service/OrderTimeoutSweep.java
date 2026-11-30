package com.canteen.order.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.order.entity.Order;
import com.canteen.order.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;

@Slf4j
@Component
@RequiredArgsConstructor
public class OrderTimeoutSweep {
    private final OrderMapper orderMapper;
    private final OrderService orderService;

    @Scheduled(fixedDelayString = "${ORDER_TIMEOUT_SWEEP_MS:60000}")
    public void closeStaleOrders() {
        var cutoff = LocalDateTime.now().minus(OrderService.PAYMENT_WINDOW);
        var staleOrders = orderMapper.selectList(new LambdaQueryWrapper<Order>()
                .in(Order::getStatus, Order.STATUS_CREATED, "PLACED")
                .le(Order::getPlacedAt, cutoff)
                .orderByAsc(Order::getPlacedAt, Order::getId)
                .last("LIMIT 500"));
        for (var stale : staleOrders) {
            try {
                orderService.timeoutCancel(stale.getId());
            } catch (RuntimeException e) {
                log.error("Timeout sweep failed for order {}", stale.getId(), e);
            }
        }
    }
}
