package com.canteen.menu;

import com.canteen.menu.dto.StockDeductRequest;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.StockReservationMapper;
import com.canteen.menu.service.StockService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class MenuServiceIntegrationTest {
    @Mock StringRedisTemplate redis;
    @Mock com.canteen.menu.mapper.DishMapper dishes;
    @Mock DailyMenuItemMapper items;
    @Mock StockReservationMapper reservations;
    StockService service;
    private final Clock clock = Clock.system(ZoneId.of("Asia/Shanghai"));

    @BeforeEach
    void setUp() {
        service = new StockService(redis, dishes, items, reservations, clock);
    }

    private StockDeductRequest request(long orderId, StockDeductRequest.StockItem... stockItems) {
        var request = new StockDeductRequest();
        request.setOrderId(orderId);
        request.setBusinessDate(LocalDate.now(clock).toString());
        request.setItems(List.of(stockItems));
        return request;
    }

    private DailyMenuItem row(long id, long dish, int stock) {
        var row = new DailyMenuItem();
        row.setId(id);
        row.setDishId(dish);
        row.setStockInit(stock);
        row.setStockLeft(stock);
        row.setStockAdjustment(0);
        return row;
    }

    private com.canteen.menu.entity.Dish dish(long id) {
        var dish = new com.canteen.menu.entity.Dish();
        dish.setId(id);
        dish.setOnShelf(1);
        return dish;
    }

    @Test void deductAndRestorePreserveDatabaseProjection() {
        var request = request(101, new StockDeductRequest.StockItem(1L, 3));
        when(reservations.lock(101)).thenReturn(null);
        when(items.lockStock(1L, LocalDate.now(clock))).thenReturn(row(1, 1, 100));
        when(dishes.selectBatchIds(anyCollection())).thenReturn(List.of(dish(1)));
        when(items.adjustStock(eq(1L), eq(-3))).thenReturn(1);
        when(items.adjustStock(eq(1L), eq(3))).thenReturn(1);
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        assertTrue(service.deduct(request));
        verify(items).adjustStock(1, -3);

        when(reservations.lock(101)).thenReturn(new StockReservationMapper.Reservation(
                101, LocalDate.now(clock), "{1=3}", "RESERVED"));
        when(items.lockStock(1L, LocalDate.now(clock))).thenReturn(row(1, 1, 97));
        service.restore(request);
        verify(items).adjustStock(1, 3);
        verify(reservations).restore(101);
    }

    @Test void batchDeductPassesAllItemsToAtomicLuaScript() {
        var request = request(102, new StockDeductRequest.StockItem(1L, 2),
                new StockDeductRequest.StockItem(2L, 1));
        when(reservations.lock(102)).thenReturn(null);
        when(items.lockStock(1L, LocalDate.now(clock))).thenReturn(row(1, 1, 10));
        when(items.lockStock(2L, LocalDate.now(clock))).thenReturn(row(2, 2, 5));
        when(dishes.selectBatchIds(anyCollection())).thenReturn(List.of(dish(1), dish(2)));
        when(items.adjustStock(eq(1L), eq(-2))).thenReturn(1);
        when(items.adjustStock(eq(2L), eq(-1))).thenReturn(1);
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        assertTrue(service.deduct(request));
        verify(redis).execute(any(DefaultRedisScript.class), eq(List.of(
                "stock:{" + LocalDate.now(clock) + "}:order:102",
                "stock:{" + LocalDate.now(clock) + "}:dish:1",
                "stock:{" + LocalDate.now(clock) + "}:dish:2")),
                any(String[].class));
    }

    @Test void oneInsufficientItemRejectsWholeBatch() {
        var request = request(103, new StockDeductRequest.StockItem(1L, 2),
                new StockDeductRequest.StockItem(2L, 6));
        when(reservations.lock(103)).thenReturn(null);
        when(items.lockStock(1L, LocalDate.now(clock))).thenReturn(row(1, 1, 10));
        when(items.lockStock(2L, LocalDate.now(clock))).thenReturn(row(2, 2, 5));
        when(dishes.selectBatchIds(anyCollection())).thenReturn(List.of(dish(1), dish(2)));
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(0L);
        assertFalse(service.deduct(request));
        verify(items, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void missingDishDoesNotIssueRedisScript() {
        var request = request(104, new StockDeductRequest.StockItem(9L, 1));
        when(reservations.lock(104)).thenReturn(null);
        when(items.lockStock(9L, LocalDate.now(clock))).thenReturn(null);
        assertFalse(service.deduct(request));
        verifyNoInteractions(redis);
    }
}
