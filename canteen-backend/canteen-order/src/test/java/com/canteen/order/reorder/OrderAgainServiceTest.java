package com.canteen.order.reorder;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDailyClient;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderAgainServiceTest {

    private static final LocalDate TARGET_DATE = LocalDate.of(2026, 12, 20);
    private static final String PICKUP_WINDOW = "11:30-12:00";

    @Mock OrderMapper orderMapper;
    @Mock OrderItemMapper orderItemMapper;
    @Mock MenuDishClient menuDishClient;
    @Mock MenuDailyClient menuDailyClient;

    private OrderAgainService service() {
        return new OrderAgainService(orderMapper, orderItemMapper, menuDishClient, menuDailyClient);
    }

    @Test
    @DisplayName("复购预览使用目标日期价格和库存并且不写入订单")
    void previewUsesTargetAvailabilityPriceAndStockWithoutWriting() {
        Order order = order(91L, 42L, 2L);
        order.setTotalCents(5400);
        when(orderMapper.selectOne(any())).thenReturn(order);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(orderItem(5L, 7L, "旧名称", 1800, 3)));
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish(7L, 2L, "白切鸡", 2200, 1)));
        when(menuDailyClient.getAvailability(2L, TARGET_DATE, LocalTime.of(11, 30), LocalTime.NOON))
                .thenReturn(Result.success(availability(dailyItem(7L, "白切鸡·周末价", 1900, 2, "LOW_STOCK", true))));

        var result = service().previewOrderAgain(42L, 91L, TARGET_DATE, PICKUP_WINDOW);
        var item = result.getItems().get(0);

        assertEquals(TARGET_DATE, result.getDate());
        assertEquals(PICKUP_WINDOW, result.getPickupWindow());
        assertEquals(5400, result.getOriginalTotalCents());
        assertEquals(3800L, result.getPreviewTotalCents());
        assertEquals(1900, item.getCurrentPriceCents());
        assertTrue(item.getPriceChanged());
        assertEquals(3, item.getOriginalQuantity());
        assertEquals(2, item.getSelectedQuantity());
        assertEquals(2, item.getStockLeft());
        assertEquals("LOW_STOCK", item.getAvailabilityStatus());
        assertEquals(5L, item.getSourceOrderItemId());
        verify(menuDailyClient).getAvailability(2L, TARGET_DATE, LocalTime.of(11, 30), LocalTime.NOON);
        verifyNoOrderWrites();
    }

    @Test
    @DisplayName("复购预览部分满足可购数量并标记售罄菜品")
    void previewCapsAvailableItemsAndMarksSoldOutItems() {
        Order order = order(91L, 42L, 2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(
                orderItem(5L, 7L, "白切鸡", 1800, 3),
                orderItem(6L, 8L, "宫保鸡丁", 1600, 2)));
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish(7L, 2L, "白切鸡", 2200, 1)));
        when(menuDishClient.getDish(8L)).thenReturn(Result.success(dish(8L, 2L, "宫保鸡丁", 1600, 1)));
        when(menuDailyClient.getAvailability(2L, TARGET_DATE, LocalTime.of(11, 30), LocalTime.NOON))
                .thenReturn(Result.success(availability(
                        dailyItem(7L, "白切鸡", 2000, 1, "AVAILABLE", true),
                        dailyItem(8L, "宫保鸡丁", 1600, 0, "SOLD_OUT", false))));

        var result = service().previewOrderAgain(42L, 91L, TARGET_DATE, PICKUP_WINDOW);

        assertEquals(List.of(1, 0), result.getItems().stream().map(OrderAgainVO.Item::getSelectedQuantity).toList());
        assertEquals(List.of("AVAILABLE", "SOLD_OUT"),
                result.getItems().stream().map(OrderAgainVO.Item::getAvailabilityStatus).toList());
        assertEquals(2000L, result.getPreviewTotalCents());
        verifyNoOrderWrites();
    }

    @Test
    @DisplayName("目标日期价格缺失时回退到菜品当前价格")
    void previewFallsBackToDishPriceWhenTargetPriceIsMissing() {
        when(orderMapper.selectOne(any())).thenReturn(order(91L, 42L, 2L));
        when(orderItemMapper.selectList(any())).thenReturn(List.of(orderItem(5L, 7L, "白切鸡", 1800, 1)));
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish(7L, 2L, "白切鸡", 2200, 1)));
        when(menuDailyClient.getAvailability(2L, TARGET_DATE, LocalTime.of(11, 30), LocalTime.NOON))
                .thenReturn(Result.success(availability(dailyItemWithoutPrice(7L, "白切鸡", 2, "AVAILABLE", true))));

        var item = service().previewOrderAgain(42L, 91L, TARGET_DATE, PICKUP_WINDOW).getItems().get(0);

        assertEquals(2200, item.getCurrentPriceCents());
        assertEquals(2200L, item.getPreviewAmountCents());
        verifyNoOrderWrites();
    }

    @Test
    @DisplayName("复购预览将所选日期/时段菜单之外的菜品标记为不可用")
    void previewMarksDishMissingFromTargetAvailability() {
        Order order = order(91L, 42L, 2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(orderItem(7L, 9L, "土豆丝", 1200, 1)));
        when(menuDishClient.getDish(9L)).thenReturn(Result.success(dish(9L, 2L, "土豆丝", 1200, 1)));
        when(menuDailyClient.getAvailability(2L, TARGET_DATE, LocalTime.of(11, 30), LocalTime.NOON))
                .thenReturn(Result.success(availability()));

        var item = service().previewOrderAgain(42L, 91L, TARGET_DATE, PICKUP_WINDOW).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("NOT_IN_TARGET_MENU", item.getAvailabilityStatus());
        assertEquals("所选日期及取餐时段没有该菜品", item.getReason());
        assertEquals(0, item.getSelectedQuantity());
        verifyNoOrderWrites();
    }

    @Test
    @DisplayName("复购预览不能读取其他账号的历史订单")
    void previewHidesAnOrderOwnedByAnotherAccount() {
        when(orderMapper.selectOne(any())).thenReturn(null);

        assertThrows(BusinessException.class,
                () -> service().previewOrderAgain(42L, 91L, TARGET_DATE, PICKUP_WINDOW));
        verifyNoInteractions(orderItemMapper, menuDishClient, menuDailyClient);
    }

    private static Order order(long id, long userId, long merchantId) {
        Order order = new Order();
        order.setId(id);
        order.setUserId(userId);
        order.setMerchantId(merchantId);
        return order;
    }

    private static OrderItem orderItem(long id, long dishId, String name, int priceCents, int quantity) {
        OrderItem item = new OrderItem();
        item.setId(id);
        item.setDishId(dishId);
        item.setDishNameSnapshot(name);
        item.setUnitPrice(priceCents);
        item.setQuantity(quantity);
        return item;
    }

    private static MenuDishClient.DishInfo dish(long id, long merchantId, String name, int priceCents, int onShelf) {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(id);
        dish.setMerchantId(merchantId);
        dish.setName(name);
        dish.setPriceCents(priceCents);
        dish.setOnShelf(onShelf);
        return dish;
    }

    private static MenuDailyClient.DailyAvailabilityItem dailyItem(
            long dishId, String name, int priceCents, int stockLeft, String status, boolean available) {
        MenuDailyClient.DailyAvailabilityItem item = new MenuDailyClient.DailyAvailabilityItem();
        item.setDishId(dishId);
        item.setName(name);
        item.setPriceCents(priceCents);
        item.setStockLeft(stockLeft);
        item.setStatus(status);
        item.setAvailable(available);
        return item;
    }

    private static MenuDailyClient.DailyAvailabilityItem dailyItemWithoutPrice(
            long dishId, String name, int stockLeft, String status, boolean available) {
        MenuDailyClient.DailyAvailabilityItem item = new MenuDailyClient.DailyAvailabilityItem();
        item.setDishId(dishId);
        item.setName(name);
        item.setStockLeft(stockLeft);
        item.setStatus(status);
        item.setAvailable(available);
        return item;
    }

    private static MenuDailyClient.DailyAvailabilityInfo availability(
            MenuDailyClient.DailyAvailabilityItem... items) {
        MenuDailyClient.DailyAvailabilityInfo availability = new MenuDailyClient.DailyAvailabilityInfo();
        availability.setItems(List.of(items));
        return availability;
    }

    private void verifyNoOrderWrites() {
        verify(orderMapper, never()).insert(any());
        verify(orderMapper, never()).updateById(any());
        verify(orderItemMapper, never()).insert(any());
        verify(orderItemMapper, never()).updateById(any());
    }
}
