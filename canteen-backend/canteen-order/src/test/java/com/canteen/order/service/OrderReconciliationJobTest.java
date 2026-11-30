package com.canteen.order.service;

import com.canteen.order.entity.Order;
import com.canteen.order.mapper.OrderMapper;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.feign.MenuServiceClient;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import com.canteen.common.result.Result;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderReconciliationJobTest {
    @InjectMocks OrderReconciliationJob job;
    @Mock OrderMapper mapper;
    @Mock OrderItemMapper items;
    @Mock MenuServiceClient menu;

    @org.junit.jupiter.api.BeforeEach void defaults() {
        when(items.countReservedUnits(any(), any())).thenReturn(List.of());
        when(menu.reconcile(any())).thenReturn(Result.success(
                new MenuServiceClient.StockReconciliation(true, Map.of())));
    }

    @Test void returnsEmptyDaySnapshot() {
        when(mapper.selectList(any())).thenReturn(List.of());
        var result = job.reconcile(LocalDate.of(2026, 1, 1));
        assertEquals(0, result.orderCount());
        assertEquals(0, result.netCents());
        assertTrue(result.balanced());
    }

    @Test void aggregatesPaidAndRefundedAmountsByStatus() {
        var paid = new Order();
        paid.setStatus(Order.STATUS_PAID);
        paid.setPaidCents(1000);
        paid.setRefundedCents(0);
        paid.setPlacedAt(LocalDateTime.of(2026, 1, 1, 12, 0));
        var refunded = new Order();
        refunded.setStatus(Order.STATUS_CANCELLED);
        refunded.setPaidCents(800);
        refunded.setRefundedCents(800);
        refunded.setPlacedAt(paid.getPlacedAt());
        when(mapper.selectList(any())).thenReturn(List.of(paid, refunded));
        var result = job.reconcile(LocalDate.of(2026, 1, 1));
        assertEquals(1800, result.chargedCents());
        assertEquals(800, result.refundedCents());
        assertEquals(1000, result.netCents());
        assertEquals(2, result.orderCount());
        assertEquals(1, result.statusCounts().get(Order.STATUS_CANCELLED));
    }

    @Test void matchesOpenReservationsAndReportsDishDiscrepancies() {
        var date = LocalDate.of(2026, 1, 1);
        var pending = new Order();
        pending.setStatus(Order.STATUS_CREATED);
        when(mapper.selectList(any())).thenReturn(List.of(pending));
        when(items.countReservedUnits(any(), any()))
                .thenReturn(List.of(new OrderItemMapper.DishUsage(7, 3)));
        when(menu.reconcile(any())).thenReturn(Result.success(
                new MenuServiceClient.StockReconciliation(true, Map.of(7L, 3L))));
        assertTrue(job.reconcile(date).balanced());

        when(menu.reconcile(any())).thenReturn(Result.success(
                new MenuServiceClient.StockReconciliation(true, Map.of(7L, 4L))));
        assertEquals(Map.of(7L, 1L), job.reconcile(date).stockDifferences());
    }

    @Test void nullLegacyAmountsAreZero() {
        var legacy = new Order();
        legacy.setStatus("PLACED");
        when(mapper.selectList(any())).thenReturn(List.of(legacy));
        var result = job.reconcile(LocalDate.of(2026, 1, 1));
        assertEquals(0, result.chargedCents());
        assertEquals(1, result.statusCounts().get(Order.STATUS_CREATED));
    }
}
