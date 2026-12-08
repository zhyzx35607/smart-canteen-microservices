package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.order.entity.FavoriteDish;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.feign.MenuMerchantClient;
import com.canteen.order.mapper.FavoriteDishMapper;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.time.LocalTime;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderAgainServiceTest {

    @Mock FavoriteDishMapper favoriteDishMapper;
    @Mock OrderMapper orderMapper;
    @Mock OrderItemMapper orderItemMapper;
    @Mock MenuDishClient menuDishClient;
    @Mock MenuInventoryClient menuInventoryClient;
    @Mock MenuMerchantClient menuMerchantClient;

    private OrderAgainService service() {
        return new OrderAgainService(favoriteDishMapper, orderMapper, orderItemMapper,
                menuDishClient, menuInventoryClient, menuMerchantClient);
    }

    @Test
    @DisplayName("收藏列表返回当前窗口、供应时段和暂停接单状态")
    void favoriteShowsCurrentWindowAndAvailability() {
        FavoriteDish favorite = new FavoriteDish();
        favorite.setUserId(42L);
        favorite.setDishId(7L);
        favorite.setMerchantId(2L);
        favorite.setDishNameSnapshot("旧菜名");
        when(favoriteDishMapper.selectList(any())).thenReturn(List.of(favorite));

        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(2L);
        dish.setName("白切鸡");
        dish.setPriceCents(2200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(4);
        inventory.setAvailable(true);
        inventory.setSoldOut(false);
        inventory.setAvailabilityFrom(LocalTime.of(11, 0));
        inventory.setAvailabilityUntil(LocalTime.of(14, 0));
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));

        MenuMerchantClient.MerchantInfo merchant = new MenuMerchantClient.MerchantInfo();
        merchant.setName("二食堂一号窗口");
        when(menuMerchantClient.getMerchant(2L)).thenReturn(Result.success(merchant));
        MenuMerchantClient.WindowHoursStatus hours = new MenuMerchantClient.WindowHoursStatus();
        hours.setStatus("PAUSED");
        hours.setAcceptingOrders(false);
        when(menuMerchantClient.getWindowHours(2L)).thenReturn(Result.success(hours));

        var item = service().listFavorites(42L).get(0);

        assertEquals("白切鸡", item.getDishName());
        assertEquals("二食堂一号窗口", item.getMerchantName());
        assertEquals(2200, item.getCurrentPriceCents());
        assertEquals(LocalTime.of(11, 0), item.getAvailabilityFrom());
        assertEquals(LocalTime.of(14, 0), item.getAvailabilityUntil());
        assertEquals("WINDOW_CLOSED", item.getAvailabilityStatus());
        assertFalse(item.getAvailable());
        assertEquals("窗口当前未营业或暂停接单", item.getReason());
    }

    @Test
    @DisplayName("复购预览返回当前价格并按库存提示调整数量")
    void previewUsesCurrentPriceAndCapsQuantityAtCurrentStock() {
        Order order = new Order();
        order.setId(91L);
        order.setUserId(42L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        OrderItem ordered = new OrderItem();
        ordered.setId(5L);
        ordered.setDishId(7L);
        ordered.setDishNameSnapshot("旧名称");
        ordered.setUnitPrice(1800);
        ordered.setQuantity(3);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(ordered));

        MenuDishClient.DishInfo currentDish = new MenuDishClient.DishInfo();
        currentDish.setId(7L);
        currentDish.setMerchantId(2L);
        currentDish.setName("白切鸡");
        currentDish.setPriceCents(2200);
        currentDish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(currentDish));
        MenuInventoryClient.InventoryInfo currentInventory = new MenuInventoryClient.InventoryInfo();
        currentInventory.setStockLeft(1);
        currentInventory.setAvailable(true);
        currentInventory.setSoldOut(false);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(currentInventory));

        var result = service().previewOrderAgain(42L, 91L);

        assertEquals(2200, result.getItems().get(0).getCurrentPriceCents());
        assertEquals(1800, result.getItems().get(0).getOriginalPriceCents());
        assertTrue(result.getItems().get(0).getPriceChanged());
        assertEquals(3, result.getItems().get(0).getOriginalQuantity());
        assertEquals(1, result.getItems().get(0).getSelectedQuantity());
        assertEquals(1, result.getItems().get(0).getStockLeft());
        assertEquals("AVAILABLE", result.getItems().get(0).getAvailabilityStatus());
        assertEquals(5L, result.getItems().get(0).getSourceOrderItemId());
        verify(orderMapper, never()).insert(any());
        verify(orderItemMapper, never()).insert(any());
    }

    @Test
    @DisplayName("复购预览明确标记售罄菜品且不创建订单")
    void previewMarksSoldOutItemsWithoutCreatingOrder() {
        Order order = new Order();
        order.setId(91L);
        order.setUserId(42L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        OrderItem ordered = new OrderItem();
        ordered.setId(6L);
        ordered.setDishId(8L);
        ordered.setDishNameSnapshot("宫保鸡丁");
        ordered.setUnitPrice(1600);
        ordered.setQuantity(2);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(ordered));

        MenuDishClient.DishInfo currentDish = new MenuDishClient.DishInfo();
        currentDish.setId(8L);
        currentDish.setMerchantId(2L);
        currentDish.setName("宫保鸡丁");
        currentDish.setPriceCents(1600);
        currentDish.setOnShelf(1);
        when(menuDishClient.getDish(8L)).thenReturn(Result.success(currentDish));
        MenuInventoryClient.InventoryInfo currentInventory = new MenuInventoryClient.InventoryInfo();
        currentInventory.setStockLeft(0);
        currentInventory.setAvailable(true);
        currentInventory.setSoldOut(true);
        when(menuInventoryClient.getInventory(8L)).thenReturn(Result.success(currentInventory));

        var result = service().previewOrderAgain(42L, 91L);
        var item = result.getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("SOLD_OUT", item.getAvailabilityStatus());
        assertEquals("今日已售罄", item.getReason());
        assertEquals(2, item.getOriginalQuantity());
        assertEquals(0, item.getSelectedQuantity());
        assertFalse(item.getPriceChanged());
        verify(orderMapper, never()).insert(any());
        verify(orderItemMapper, never()).insert(any());
    }

    @Test
    @DisplayName("复购预览不能读取其他账号的历史订单")
    void previewHidesAnOrderOwnedByAnotherAccount() {
        when(orderMapper.selectOne(any())).thenReturn(null);

        assertThrows(BusinessException.class, () -> service().previewOrderAgain(42L, 91L));
        verifyNoInteractions(orderItemMapper, menuDishClient, menuInventoryClient);
    }
}
