package com.canteen.order.listener;

import com.canteen.order.service.OrderService;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cloud.stream.function.StreamBridge;
import org.springframework.context.annotation.Bean;
import org.springframework.messaging.Message;
import org.springframework.messaging.support.ErrorMessage;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;

/**
 * RocketMQ 延时消息消费者：消费 order.timeout 主题
 * 订单下单 30min 后若仍未被接单/支付，自动取消并回滚库存
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class OrderTimeoutListener {

    private final OrderService orderService;
    private final StreamBridge streamBridge;
    private final MeterRegistry meterRegistry;

    @Bean
    public Consumer<ErrorMessage> publishTimeoutDeadLetter() {
        return error -> {
            Message<?> failed = error.getOriginalMessage();
            if (failed == null) {
                throw new IllegalStateException("Timeout recovery could not identify the failed message", error.getPayload());
            }
            Object payload = failed.getPayload();
            String orderId = payload instanceof byte[] bytes
                    ? new String(bytes, StandardCharsets.UTF_8)
                    : payload.toString();
            if (!streamBridge.send("orderTimeoutDeadLetter-out-0", orderId)) {
                throw new IllegalStateException("Could not publish timeout dead letter", error.getPayload());
            }
        };
    }

    @Bean
    public Consumer<String> orderTimeoutDeadLetter() {
        var alerts = meterRegistry.counter("canteen.order.timeout.dead.letters");
        return orderId -> {
            alerts.increment();
            log.error("Order timeout dead letter requires review: orderId={}", orderId);
        };
    }

    @Bean
    public Consumer<String> orderTimeout() {
        return orderIdStr -> {
            try {
                if (orderIdStr == null || !orderIdStr.equals(orderIdStr.trim())) {
                    log.error("Invalid orderId in timeout message: {}", orderIdStr);
                    return;
                }
                Long orderId = Long.valueOf(orderIdStr);
                log.info("Received order timeout message: orderId={}", orderId);
                orderService.timeoutCancel(orderId);
            } catch (NumberFormatException e) {
                log.error("Invalid orderId in timeout message: {}", orderIdStr, e);
            } catch (Exception e) {
                log.error("Failed to process order timeout. Retrying orderId={}",
                        orderIdStr, e);
                throw e;
            }
        };
    }
}
