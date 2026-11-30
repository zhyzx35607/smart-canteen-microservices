package com.canteen.order.service;

import com.canteen.order.entity.Order;
import com.canteen.order.mapper.OrderMapper;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.feign.MenuServiceClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.TreeMap;

/** Produces daily count and financial snapshots for audit reconciliation. */
@Slf4j
@Component
@RequiredArgsConstructor
public class OrderReconciliationJob {

    private final OrderMapper orderMapper;
    private final OrderItemMapper orderItems;
    private final MenuServiceClient menu;

    @Transactional(readOnly = true)
    @Scheduled(cron = "${RECONCILIATION_CRON:0 10 0 * * *}")
    public DailyReconciliation reconcilePreviousDay() {
        return reconcile(LocalDate.now().minusDays(1));
    }

    @Transactional(readOnly = true)
    public DailyReconciliation reconcile(LocalDate date) {
        var rows = orderMapper.selectList(new com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<Order>()
                .ge(Order::getPlacedAt, date.atStartOfDay())
                .lt(Order::getPlacedAt, date.plusDays(1).atStartOfDay()));
        Map<String, Long> counts = new HashMap<>();
        Map<Long, Long> orderUnits = new TreeMap<>();
        for (var item : orderItems.countPaidUnits(date.atStartOfDay(), date.plusDays(1).atStartOfDay())) {
            orderUnits.merge(item.dishId(), item.units(), Long::sum);
        }
        long charged = 0;
        long refunded = 0;
        long financialMismatches = 0;
        for (Order order : rows) {
            counts.merge(normalize(order.getStatus()), 1L, Long::sum);
            int paid = cents(order.getPaidCents());
            int returned = cents(order.getRefundedCents());
            charged += paid;
            refunded += returned;
            String status = normalize(order.getStatus());
            boolean closed = Order.STATUS_CANCELLED.equals(status) || Order.STATUS_TIMEOUT_CLOSED.equals(status);
            boolean pending = Order.STATUS_CREATED.equals(status);
            if (paid < 0 || returned < 0 || (paid != 0 && paid != cents(order.getTotalCents()))
                    || (pending && paid != 0) || (!pending && !closed && paid != cents(order.getTotalCents()))
                    || returned != (closed ? paid : 0)) {
                financialMismatches++;
            }
        }
        var expected = orderItems.countReservedUnits(date.atStartOfDay(), date.plusDays(1).atStartOfDay());
        var stockDifferences = new TreeMap<Long, Long>();
        boolean inventoryAvailable = false;
        try {
            var reply = menu.reconcile(date);
            if (reply != null && reply.getCode() == 0 && reply.getData() != null) {
                inventoryAvailable = reply.getData().balanced();
                stockDifferences.putAll(reply.getData().unitsUsedByDish());
                orderUnits.forEach((dishId, units) -> stockDifferences.merge(dishId, -units, Long::sum));
                stockDifferences.values().removeIf(units -> units == 0);
            }
        } catch (RuntimeException unavailable) {
            log.error("Could not retrieve stock reconciliation for {}", date, unavailable);
        }
        var report = new DailyReconciliation(date, rows.size(), Map.copyOf(counts), charged, refunded,
                charged - refunded, financialMismatches, inventoryAvailable, Map.copyOf(stockDifferences));
        if (!report.balanced()) {
            log.error("Daily reconciliation discrepancy date={} financialMismatches={} inventoryValid={} stockDifferences={}",
                    date, financialMismatches, inventoryAvailable, stockDifferences);
        }
        log.info("Daily order reconciliation date={} orders={} chargedCents={} refundedCents={} netCents={}",
                date, report.orderCount(), charged, refunded, report.netCents());
        return report;
    }

    private static int cents(Integer value) {
        return value == null ? 0 : value;
    }

    private static String normalize(String status) {
        return switch (status) {
            case "PLACED" -> Order.STATUS_CREATED;
            case "ACCEPTED" -> Order.STATUS_PAID;
            case "WAITING_PICKUP" -> Order.STATUS_READY_FOR_PICKUP;
            case "PICKED_UP" -> Order.STATUS_COMPLETED;
            case "CANCELED" -> Order.STATUS_CANCELLED;
            default -> status;
        };
    }

    public record DailyReconciliation(LocalDate businessDate, int orderCount, Map<String, Long> statusCounts,
                                      long chargedCents, long refundedCents, long netCents, long financialMismatches,
                                      boolean inventoryValid, Map<Long, Long> stockDifferences) {
        public boolean balanced() {
            return financialMismatches == 0 && inventoryValid && stockDifferences.isEmpty();
        }
    }
}
