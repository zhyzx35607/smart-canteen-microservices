package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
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
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderIdempotencyTest {
    private static final Clock TEST_CLOCK = Clock.fixed(
            Instant.parse("2026-12-18T03:00:00Z"), ZoneId.of("Asia/Shanghai"));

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
                pickupClient, states, redis, rocketMQ, TEST_CLOCK);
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

        assertEquals("商家暂时停止接单", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verifyNoInteractions(dishClient, inventoryClient, menuClient, pickupClient);
    }

    @Test void closedWindowRejectsNewOrderBeforeWritingOrReservingAnything() {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("CLOSED");
        window.setAcceptingOrders(false);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "closed-key"));

        assertEquals("当前不在营业时段", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verify(itemMapper, never()).insert(any(OrderItem.class));
        verifyNoInteractions(dishClient, inventoryClient, menuClient, pickupClient);
    }

    @Test void unconfiguredWindowRejectsNewOrderBeforeWritingOrReservingAnything() {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("UNCONFIGURED");
        window.setAcceptingOrders(false);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class, () -> service.placeOrder(1L, request(1), "unconfigured-key"));

        assertEquals("营业时段尚未配置，暂无法确认开餐时间", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verify(itemMapper, never()).insert(any(OrderItem.class));
        verifyNoInteractions(dishClient, inventoryClient, menuClient, pickupClient);
    }

    @Test void openWindowThatIsNotAcceptingOrdersRejectsBeforeWritingOrReservingAnything() {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("OPEN");
        window.setAcceptingOrders(false);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class,
                () -> service.placeOrder(1L, request(1), "not-accepting-key"));

        assertEquals("当前暂不能下单", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verify(itemMapper, never()).insert(any(OrderItem.class));
        verifyNoInteractions(dishClient, inventoryClient, menuClient, pickupClient);
    }

    @ParameterizedTest
    @CsvSource({
            "CLOSED, 当前不在营业时段",
            "PAUSED, 商家暂时停止接单",
            "UNCONFIGURED, 营业时段尚未配置，暂无法确认开餐时间"
    })
    void nonOpenWindowRejectsEvenWhenAcceptingOrdersIsTrue(String status, String expectedMessage) {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus(status);
        window.setAcceptingOrders(true);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var error = assertThrows(BusinessException.class,
                () -> service.placeOrder(1L, request(1), "accepting-non-open-" + status));

        assertEquals(ResultCode.ORDER_STATUS_ILLEGAL.getCode(), error.getCode());
        assertEquals(expectedMessage, error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verify(itemMapper, never()).insert(any(OrderItem.class));
        verifyNoInteractions(dailyMenuClient, dishClient, inventoryClient, menuClient, pickupClient);
    }

    @Test void offShelfDishIsRejectedBeforeOrderOrInventorySideEffects() {
        givenOpenWindowAndPickupSlot();
        var dish = new MenuDishClient.DishInfo();
        dish.setId(2L);
        dish.setMerchantId(1L);
        dish.setOnShelf(0);
        when(dishClient.getDish(2L)).thenReturn(Result.success(dish));

        var error = assertThrows(BusinessException.class,
                () -> service.placeOrder(1L, request(1), "off-shelf-key"));

        assertEquals(ResultCode.MENU_DISH_OFF_SHELF.getCode(), error.getCode());
        assertEquals("菜品已下架", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verify(itemMapper, never()).insert(any(OrderItem.class));
        verifyNoInteractions(inventoryClient, menuClient, pickupClient);
    }

    @Test void inventoryIsUnavailableAtExactAvailabilityUntilCutoff() {
        givenOpenWindowAndPickupSlot();
        var dish = new MenuDishClient.DishInfo();
        dish.setId(2L);
        dish.setMerchantId(1L);
        dish.setName("午餐");
        dish.setPriceCents(1800);
        dish.setOnShelf(1);
        when(dishClient.getDish(2L)).thenReturn(Result.success(dish));

        var inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(5);
        inventory.setSoldOut(false);
        inventory.setAvailable(true);
        inventory.setAvailabilityFrom(LocalTime.of(10, 0));
        inventory.setAvailabilityUntil(LocalTime.of(11, 0));
        when(inventoryClient.getInventory(2L)).thenReturn(Result.success(inventory));

        var error = assertThrows(BusinessException.class,
                () -> service.placeOrder(1L, request(1), "availability-cutoff-key"));

        assertEquals(ResultCode.MENU_STOCK_INSUFFICIENT.getCode(), error.getCode());
        assertEquals("库存不足: 菜品已售罄或当前不在供应时段", error.getMessage());
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).reservePickupWindow(anyLong(), any(), anyString());
        verify(itemMapper, never()).insert(any(OrderItem.class));
        verify(inventoryClient).getInventory(2L);
        verifyNoInteractions(menuClient, pickupClient);
    }

    private void givenOpenWindowAndPickupSlot() {
        var window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("OPEN");
        window.setAcceptingOrders(true);
        when(merchantClient.getWindowHours(1L)).thenReturn(Result.success(window));

        var dailyMenu = new MenuDailyClient.DailyMenuInfo();
        dailyMenu.setBizDate(LocalDate.now(TEST_CLOCK));
        dailyMenu.setSellStart(LocalTime.of(11, 0));
        dailyMenu.setSellEnd(LocalTime.of(11, 30));
        when(dailyMenuClient.getTodayMenu(1L)).thenReturn(Result.success(dailyMenu));

        var merchant = new MenuMerchantClient.MerchantInfo();
        merchant.setId(1L);
        merchant.setName("窗口一");
        merchant.setCounterId("C01");
        when(merchantClient.getMerchant(1L)).thenReturn(Result.success(merchant));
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
