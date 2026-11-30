package com.canteen.menu.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.menu.dto.StockDeductRequest;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.StockReservationMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class StockServiceTest {
    @InjectMocks StockService service;
    @Mock StringRedisTemplate redis;
    @Mock DishMapper dishes;
    @Mock DailyMenuItemMapper menuItems;
    @Mock StockReservationMapper reservations;

    private StockDeductRequest request(long order, int quantity) {
        var request = new StockDeductRequest();
        request.setOrderId(order);
        request.setBusinessDate(LocalDate.now().toString());
        request.setItems(List.of(new StockDeductRequest.StockItem(1L, quantity)));
        return request;
    }

    private DailyMenuItem stock(int amount) {
        var row = new DailyMenuItem();
        row.setId(1L);
        row.setDishId(1L);
        row.setStockLeft(amount);
        row.setStockInit(20);
        row.setStockAdjustment(0);
        return row;
    }

    @Test void deductReturnsFalseWhenMenuEntryIsMissing() {
        when(reservations.lock(1)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(null);
        assertFalse(service.deduct(request(1, 1)));
    }

    @Test void deductReturnsFalseWhenRedisRejectsReservation() {
        when(reservations.lock(1)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(3));
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(0L);
        assertFalse(service.deduct(request(1, 4)));
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void deductCreatesReservationAndAdjustsDatabase() {
        when(reservations.lock(2)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(10));
        when(menuItems.adjustStock(eq(1L), eq(-3))).thenReturn(1);
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        assertTrue(service.deduct(request(2, 3)));
        verify(menuItems).adjustStock(1, -3);
        verify(reservations).reserve(eq(2L), any(), contains("1=3"));
    }

    @Test void deductExistingReservationIsIdempotent() {
        when(reservations.lock(3)).thenReturn(new StockReservationMapper.Reservation(
                3, LocalDate.now(), "{1=3}", "RESERVED"));
        assertTrue(service.deduct(request(3, 3)));
        verifyNoInteractions(redis);
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void restoredReservationCannotBeDeductedAgain() {
        when(reservations.lock(3)).thenReturn(new StockReservationMapper.Reservation(
                3, LocalDate.now(), "{1=3}", "RESTORED"));
        assertFalse(service.deduct(request(3, 3)));
    }

    @Test void reservationCannotBeReusedWithDifferentQuantities() {
        when(reservations.lock(3)).thenReturn(new StockReservationMapper.Reservation(
                3, LocalDate.now(), "{1=3}", "RESERVED"));
        assertThrows(BusinessException.class, () -> service.deduct(request(3, 4)));
    }

    @Test void restoreMissingReservationIsNoop() {
        when(reservations.lock(4)).thenReturn(null);
        service.restore(request(4, 3));
        verifyNoInteractions(redis);
    }

    @Test void restoreExistingReservationIncreasesBalancesOnce() {
        when(reservations.lock(5)).thenReturn(new StockReservationMapper.Reservation(
                5, LocalDate.now(), "{1=3}", "RESERVED"));
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(7));
        when(menuItems.adjustStock(eq(1L), eq(3))).thenReturn(1);
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        service.restore(request(5, 3));
        verify(menuItems).adjustStock(1, 3);
        verify(reservations).restore(5);
    }

    @Test void repeatedRestoreIsIdempotent() {
        when(reservations.lock(5)).thenReturn(new StockReservationMapper.Reservation(
                5, LocalDate.now(), "{1=3}", "RESTORED"));
        service.restore(request(5, 3));
        verifyNoInteractions(redis);
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void restoreDoesNotTouchRedisWhenRestoreScriptRejects() {
        when(reservations.lock(5)).thenReturn(new StockReservationMapper.Reservation(
                5, LocalDate.now(), "{1=3}", "RESERVED"));
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(7));
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(0L);
        assertThrows(BusinessException.class, () -> service.restore(request(5, 3)));
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void getStockViewIncludesRestockThreshold() {
        var dish = new Dish();
        dish.setId(1L);
        dish.setThreshold(5);
        when(dishes.selectById(1L)).thenReturn(dish);
        when(menuItems.findStock(eq(1L), any())).thenReturn(stock(4));
        assertTrue(service.getStockView(1).replenishmentSuggested());
        assertEquals(4, service.getStockView(1).stockLeft());
    }

    @Test void estimateStockUpdatesProjectionAndDatabase() {
        var row = stock(4);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(row);
        when(menuItems.recordEstimate(1, 10, 6)).thenReturn(1);
        var operations = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(operations);
        when(dishes.selectById(1L)).thenReturn(new Dish());
        when(menuItems.findStock(eq(1L), any())).thenReturn(stock(10));
        assertEquals(10, service.estimateStock(1, 10).stockLeft());
        verify(menuItems).recordEstimate(1, 10, 6);
        verify(operations).set(startsWith("stock:"), eq("10"), any(java.time.Duration.class));
    }

    @Test void estimateUnknownMenuDishFails() {
        when(menuItems.lockStock(eq(9L), any())).thenReturn(null);
        assertThrows(BusinessException.class, () -> service.estimateStock(9, 10));
    }

    @Test void invalidQuantityFailsBeforeDatabaseChanges() {
        assertThrows(IllegalArgumentException.class, () -> service.deduct(request(7, 0)));
        verifyNoInteractions(menuItems, redis);
    }
}
