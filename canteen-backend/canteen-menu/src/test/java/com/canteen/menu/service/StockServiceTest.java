package com.canteen.menu.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.menu.dto.StockDeductRequest;
import com.canteen.menu.dto.StockReplaceRequest;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.StockReservationMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class StockServiceTest {
    StockService service;
    @Mock StringRedisTemplate redis;
    @Mock DishMapper dishes;
    @Mock DailyMenuItemMapper menuItems;
    @Mock StockReservationMapper reservations;
    private final Clock clock = Clock.system(ZoneId.of("Asia/Shanghai"));

    @BeforeEach
    void setUp() {
        service = new StockService(redis, dishes, menuItems, reservations, clock);
    }

    private StockDeductRequest request(long order, int quantity) {
        var request = new StockDeductRequest();
        request.setOrderId(order);
        request.setBusinessDate(LocalDate.now(clock).toString());
        request.setItems(List.of(new StockDeductRequest.StockItem(1L, quantity)));
        return request;
    }

    private DailyMenuItem stock(int amount) {
        return stock(1L, amount);
    }

    private DailyMenuItem stock(long dishId, int amount) {
        var row = new DailyMenuItem();
        row.setId(dishId);
        row.setDishId(dishId);
        row.setStockLeft(amount);
        row.setStockInit(20);
        row.setStockAdjustment(0);
        row.setSoldOut(false);
        return row;
    }

    private Dish dish(long dishId, int onShelf) {
        var dish = new Dish();
        dish.setId(dishId);
        dish.setOnShelf(onShelf);
        return dish;
    }

    private StockReplaceRequest replacementRequest(long orderId) {
        var request = new StockReplaceRequest();
        request.setOrderId(orderId);
        request.setBusinessDate(LocalDate.now(clock).toString());
        request.setCurrentItems(List.of(new StockReplaceRequest.StockItem(1L, 3)));
        request.setReplacementItems(List.of(new StockReplaceRequest.StockItem(2L, 3)));
        return request;
    }

    @Test void deductReturnsFalseWhenMenuEntryIsMissing() {
        when(reservations.lock(1)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(null);
        assertFalse(service.deduct(request(1, 1)));
    }

    @Test void deductReturnsFalseWhenRedisRejectsReservation() {
        when(reservations.lock(1)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(3));
        when(dishes.selectBatchIds(anyCollection())).thenReturn(List.of(dish(1, 1)));
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(0L);
        assertFalse(service.deduct(request(1, 4)));
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void deductRejectsManuallySoldOutDishBeforeRedisReservation() {
        var soldOut = stock(12);
        soldOut.setSoldOut(true);
        when(reservations.lock(11)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(soldOut);

        assertFalse(service.deduct(request(11, 1)));

        verifyNoInteractions(redis);
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void deductRejectsOffShelfDishBeforeRedisReservation() {
        when(reservations.lock(12)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(12));
        when(dishes.selectBatchIds(anyCollection())).thenReturn(List.of(dish(1, 0)));

        assertFalse(service.deduct(request(12, 1)));

        verifyNoInteractions(redis);
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void deductRejectsZeroDatabaseStockBeforeRedisReservation() {
        when(reservations.lock(13)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(0));

        assertFalse(service.deduct(request(13, 1)));

        verifyNoInteractions(redis);
    }

    @Test void deductCreatesReservationAndAdjustsDatabase() {
        when(reservations.lock(2)).thenReturn(null);
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(10));
        when(dishes.selectBatchIds(anyCollection())).thenReturn(List.of(dish(1, 1)));
        when(menuItems.adjustStock(eq(1L), eq(-3))).thenReturn(1);
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        assertTrue(service.deduct(request(2, 3)));
        verify(menuItems).adjustStock(1, -3);
        verify(reservations).reserve(eq(2L), any(), contains("1=3"));
    }

    @Test void deductExistingReservationIsIdempotent() {
        when(reservations.lock(3)).thenReturn(new StockReservationMapper.Reservation(
                3, LocalDate.now(clock), "{1=3}", "RESERVED"));
        assertTrue(service.deduct(request(3, 3)));
        verifyNoInteractions(redis);
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void restoredReservationCannotBeDeductedAgain() {
        when(reservations.lock(3)).thenReturn(new StockReservationMapper.Reservation(
                3, LocalDate.now(clock), "{1=3}", "RESTORED"));
        assertFalse(service.deduct(request(3, 3)));
    }

    @Test void reservationCannotBeReusedWithDifferentQuantities() {
        when(reservations.lock(3)).thenReturn(new StockReservationMapper.Reservation(
                3, LocalDate.now(clock), "{1=3}", "RESERVED"));
        assertThrows(BusinessException.class, () -> service.deduct(request(3, 4)));
    }

    @Test void restoreMissingReservationIsNoop() {
        when(reservations.lock(4)).thenReturn(null);
        service.restore(request(4, 3));
        verifyNoInteractions(redis);
    }

    @Test void restoreExistingReservationIncreasesBalancesOnce() {
        when(reservations.lock(5)).thenReturn(new StockReservationMapper.Reservation(
                5, LocalDate.now(clock), "{1=3}", "RESERVED"));
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(7));
        when(menuItems.adjustStock(eq(1L), eq(3))).thenReturn(1);
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        service.restore(request(5, 3));
        verify(menuItems).adjustStock(1, 3);
        verify(reservations).restore(5);
    }

    @Test void repeatedRestoreIsIdempotent() {
        when(reservations.lock(5)).thenReturn(new StockReservationMapper.Reservation(
                5, LocalDate.now(clock), "{1=3}", "RESTORED"));
        service.restore(request(5, 3));
        verifyNoInteractions(redis);
        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
    }

    @Test void restoreDoesNotTouchRedisWhenRestoreScriptRejects() {
        when(reservations.lock(5)).thenReturn(new StockReservationMapper.Reservation(
                5, LocalDate.now(clock), "{1=3}", "RESERVED"));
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

    @Test void replaceReservationMovesStockAndUpdatesStoredQuantities() {
        when(reservations.lock(8)).thenReturn(new StockReservationMapper.Reservation(
                8, LocalDate.now(clock), "{1=3}", "RESERVED"));
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(1L, 7));
        when(menuItems.lockStock(eq(2L), any())).thenReturn(stock(2L, 10));
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(1L);
        when(menuItems.adjustStock(1L, 3)).thenReturn(1);
        when(menuItems.adjustStock(2L, -3)).thenReturn(1);
        when(reservations.replaceQuantities(8L, "{2=3}")).thenReturn(1);

        assertTrue(service.replace(replacementRequest(8)));

        verify(menuItems).adjustStock(1L, 3);
        verify(menuItems).adjustStock(2L, -3);
        verify(reservations).replaceQuantities(8L, "{2=3}");
    }

    @Test void repeatedReplacementRecognizesTheAlreadyUpdatedReservation() {
        when(reservations.lock(9)).thenReturn(new StockReservationMapper.Reservation(
                9, LocalDate.now(clock), "{2=3}", "RESERVED"));

        assertTrue(service.replace(replacementRequest(9)));

        verifyNoInteractions(menuItems, redis);
        verify(reservations, never()).replaceQuantities(anyLong(), anyString());
    }

    @Test void replacementReturnsFalseWhenRedisCannotReserveTheSubstitute() {
        when(reservations.lock(10)).thenReturn(new StockReservationMapper.Reservation(
                10, LocalDate.now(clock), "{1=3}", "RESERVED"));
        when(menuItems.lockStock(eq(1L), any())).thenReturn(stock(1L, 7));
        when(menuItems.lockStock(eq(2L), any())).thenReturn(stock(2L, 2));
        when(redis.execute(any(DefaultRedisScript.class), anyList(), any(String[].class))).thenReturn(0L);

        assertFalse(service.replace(replacementRequest(10)));

        verify(menuItems, never()).adjustStock(anyLong(), anyInt());
        verify(reservations, never()).replaceQuantities(anyLong(), anyString());
    }
}
