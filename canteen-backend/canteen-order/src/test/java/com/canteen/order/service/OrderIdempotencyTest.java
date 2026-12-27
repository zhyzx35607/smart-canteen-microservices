package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.order.config.RocketMQConfig;
import com.canteen.order.dto.PlaceOrderRequest;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.*;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderIdempotencyTest {
    @Mock OrderMapper orderMapper;
    @Mock OrderItemMapper itemMapper;
    @Mock MenuDishClient dishClient;
    @Mock MenuInventoryClient inventoryClient;
    @Mock MenuMerchantClient merchantClient;
    @Mock MenuDailyClient dailyMenuClient;
    @Mock MenuServiceClient menuClient;
    @Mock PickupServiceClient pickupClient;
    @Mock OrderStateMachine states;
    @Mock StringRedisTemplate redis;
    @Mock ValueOperations<String, String> values;
    @Mock RocketMQConfig rocketMQ;
    OrderService service;

    @BeforeEach void setUp() {
        service = new OrderService(orderMapper, itemMapper, dishClient, inventoryClient, merchantClient, dailyMenuClient, menuClient,
                pickupClient, states, redis, rocketMQ,
                Clock.fixed(Instant.parse("2026-12-23T03:15:00Z"), ZoneId.of("Asia/Shanghai")));
    }

    private PlaceOrderRequest request(int quantity) {
        var request = new PlaceOrderRequest();
        request.setMerchantId(1L);
        request.setPickupWindow("11:00-11:30");
        var item = new PlaceOrderRequest.OrderItemDTO();
        item.setDishId(2L);
        item.setQuantity(quantity);
        request.setItems(List.of(item));
        return request;
    }

    private Order existing(String fingerprint) {
        var order = new Order();
        order.setId(12L);
        order.setUserId(1L);
        order.setIdempotencyKey(cn.hutool.crypto.digest.DigestUtil.sha256Hex("same-key"));
        order.setRequestFingerprint(fingerprint);
        order.setStatus(Order.STATUS_CREATED);
        return order;
    }

    @Test void requiresAnIdempotencyKey() {
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), null));
    }

    @Test void rejectsBlankIdempotencyKey() {
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "  "));
    }

    @Test void rejectsOversizeIdempotencyKey() {
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "x".repeat(129)));
    }

    @Test void replaysMatchingExistingOrderWithoutDownstreamCalls() {
        var req = request(1);
        var fingerprint = cn.hutool.crypto.digest.DigestUtil.sha256Hex("1:11:00-11:30:{2=1}");
        when(orderMapper.selectOne(any())).thenReturn(existing(fingerprint));
        when(itemMapper.selectList(any())).thenReturn(List.of(new OrderItem()));
        assertEquals(12L, service.placeOrder(1L, req, "same-key").getId());
        verifyNoInteractions(dishClient, inventoryClient, merchantClient, menuClient);
    }

    @Test void rejectsChangedBodyWithSameKey() {
        when(orderMapper.selectOne(any())).thenReturn(existing("some-other-fingerprint"));
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "same-key"));
    }

    @Test void pausedWindowRejectsNewOrderBeforeWritingOrReservingAnything() {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("PAUSED");
        window.setAcceptingOrders(false);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "paused-key"));

        assertTrue(error.getMessage().contains("窗口临时暂停接单"));
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verifyNoInteractions(dishClient, inventoryClient, menuClient, pickupClient);
    }

    @ParameterizedTest
    @CsvSource(value = {"CLOSED,true", "UNKNOWN,true", "OPEN,false", "OPEN,null", "UNCONFIGURED,false"}, nullValues = "null")
    void onlyExplicitlyOpenAndAcceptingWindowCanPlaceNewOrder(String status, Boolean acceptingOrders) {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus(status);
        window.setAcceptingOrders(acceptingOrders);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "closed-key"));

        assertEquals(30001, error.getCode());
        assertEquals("订单状态非法: 窗口当前未营业，暂不能下单", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verifyNoInteractions(dailyMenuClient, dishClient, inventoryClient, menuClient, pickupClient);
    }

    @Test void closedWindowRejectsNewOrderBeforeWritingOrReservingAnything() {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("CLOSED");
        window.setAcceptingOrders(false);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "closed-key"));

        assertTrue(error.getMessage().contains("窗口当前未营业"));
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verifyNoInteractions(dishClient, inventoryClient, dailyMenuClient, menuClient, pickupClient);
    }

    @ParameterizedTest
    @CsvSource({"CLOSED, 窗口当前未营业", "PAUSED, 窗口临时暂停接单"})
    void windowClosingDuringValidationRejectsOrderBeforeWritingOrReservingAnything(String status, String reason) {
        var open = new MenuMerchantClient.WindowHoursStatus();
        open.setStatus("OPEN");
        open.setAcceptingOrders(true);
        var closed = new MenuMerchantClient.WindowHoursStatus();
        closed.setStatus(status);
        closed.setAcceptingOrders(false);
        closed.setNextOpenAt(LocalDateTime.of(2026, 12, 23, 17, 0));
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(open), Result.success(closed));

        var dailyMenu = new MenuDailyClient.DailyMenuInfo();
        dailyMenu.setSellStart(LocalTime.of(11, 0));
        dailyMenu.setSellEnd(LocalTime.of(11, 30));
        when(dailyMenuClient.getTodayMenu(1L)).thenReturn(Result.success(dailyMenu));
        var merchant = new MenuMerchantClient.MerchantInfo();
        merchant.setCounterId("C01");
        when(merchantClient.getMerchant(1L)).thenReturn(Result.success(merchant));
        var dish = new MenuDishClient.DishInfo();
        dish.setId(2L);
        dish.setMerchantId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(dishClient.getDish(2L)).thenReturn(Result.success(dish));
        var inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(10);
        inventory.setAvailable(true);
        inventory.setSoldOut(false);
        when(inventoryClient.getInventory(2L)).thenReturn(Result.success(inventory));
        lenient().when(redis.opsForValue()).thenReturn(values);
        lenient().when(values.increment(anyString())).thenReturn(1L);

        assertAll(
                () -> {
                    var error = assertThrows(BusinessException.class,
                            () -> service.placeOrder(1L, request(1), "closing-window-key"));
                    assertEquals("订单状态非法: " + reason + "，暂不能下单，预计 2026-12-23 17:00 恢复接单", error.getMessage());
                },
                () -> verify(merchantClient, times(2)).getWindowHours(1L),
                () -> verify(inventoryClient).getInventory(2L),
                () -> verify(orderMapper, never()).insert(any(Order.class)),
                () -> verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString()),
                () -> verifyNoInteractions(itemMapper, menuClient, pickupClient));
    }

    @Test void fingerprintIgnoresOrderLineOrdering() {
        var one = new PlaceOrderRequest();
        one.setMerchantId(1L);
        one.setPickupWindow("11:00-11:30");
        var first = new PlaceOrderRequest.OrderItemDTO();
        first.setDishId(2L);
        first.setQuantity(1);
        var second = new PlaceOrderRequest.OrderItemDTO();
        second.setDishId(1L);
        second.setQuantity(2);
        one.setItems(List.of(first, second));
        String f1 = cn.hutool.crypto.digest.DigestUtil.sha256Hex("1:11:00-11:30:{1=2, 2=1}");
        when(orderMapper.selectOne(any())).thenReturn(existing(f1));
        when(itemMapper.selectList(any())).thenReturn(List.of());
        assertDoesNotThrow(() -> service.placeOrder(1L, one, "same-key"));
    }

    @Test void fingerprintAggregatesRepeatedDishLines() {
        var one = new PlaceOrderRequest();
        one.setMerchantId(1L);
        one.setPickupWindow("11:00-11:30");
        var first = new PlaceOrderRequest.OrderItemDTO();
        first.setDishId(2L);
        first.setQuantity(1);
        var second = new PlaceOrderRequest.OrderItemDTO();
        second.setDishId(2L);
        second.setQuantity(2);
        one.setItems(List.of(first, second));
        when(orderMapper.selectOne(any())).thenReturn(existing(
                cn.hutool.crypto.digest.DigestUtil.sha256Hex("1:11:00-11:30:{2=3}")));
        when(itemMapper.selectList(any())).thenReturn(List.of());
        assertDoesNotThrow(() -> service.placeOrder(1L, one, "same-key"));
    }

    @Test void requestFingerprintContainsMerchant() {
        when(orderMapper.selectOne(any())).thenReturn(existing(
                cn.hutool.crypto.digest.DigestUtil.sha256Hex("2:11:00-11:30:{2=1}")));
        var req = request(1);
        req.setMerchantId(1L);
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, req, "same-key"));
    }

    @Test void requestFingerprintContainsPickupWindow() {
        when(orderMapper.selectOne(any())).thenReturn(existing(
                cn.hutool.crypto.digest.DigestUtil.sha256Hex("1:12:00-12:30:{2=1}")));
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "same-key"));
    }

    @Test void requestFingerprintContainsItemNote() {
        when(orderMapper.selectOne(any())).thenReturn(existing(
                cn.hutool.crypto.digest.DigestUtil.sha256Hex("1:11:00-11:30:{2=1}")));
        var req = request(1);
        req.getItems().get(0).setNote("少辣");
        assertThrows(BusinessException.class, () -> service.placeOrder(1L, req, "same-key"));
    }
}
