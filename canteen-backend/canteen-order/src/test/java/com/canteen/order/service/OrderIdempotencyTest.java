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

import java.time.Clock;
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
    @Mock RocketMQConfig rocketMQ;
    OrderService service;

    @BeforeEach void setUp() {
        service = new OrderService(orderMapper, itemMapper, dishClient, inventoryClient, merchantClient, dailyMenuClient, menuClient,
                pickupClient, states, redis, rocketMQ, Clock.systemDefaultZone());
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
