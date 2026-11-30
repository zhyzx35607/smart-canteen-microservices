package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.order.entity.Order;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.Set;

@Component
public class OrderStateMachine {

    private static final Map<String, Set<String>> TRANSITIONS = Map.of(
            "pay", Set.of(Order.STATUS_CREATED, "PLACED"),
            "accept", Set.of(Order.STATUS_PAID, "ACCEPTED"),
            "start", Set.of(Order.STATUS_PAID, "ACCEPTED"),
            "ready", Set.of(Order.STATUS_PREPARING),
            "pickup", Set.of(Order.STATUS_READY_FOR_PICKUP, "WAITING_PICKUP"),
            "cancel", Set.of(Order.STATUS_CREATED, Order.STATUS_PAID, "PLACED", "ACCEPTED"),
            "timeout", Set.of(Order.STATUS_CREATED, "PLACED")
    );

    private static final Map<String, String> NEXT_STATUS = Map.of(
            "pay", Order.STATUS_PAID,
            "accept", Order.STATUS_PREPARING,
            "start", Order.STATUS_PREPARING,
            "ready", Order.STATUS_WAITING_PICKUP,
            "pickup", Order.STATUS_PICKED_UP,
            "cancel", Order.STATUS_CANCELLED,
            "timeout", Order.STATUS_TIMEOUT_CLOSED
    );

    public String transition(String currentStatus, String event) {
        Set<String> allowedFrom = event == null ? null : TRANSITIONS.get(event);
        if (currentStatus == null || allowedFrom == null || !allowedFrom.contains(currentStatus)) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL,
                    String.format("不允许从 %s 执行 %s 操作", currentStatus, event));
        }
        return NEXT_STATUS.get(event);
    }
}
