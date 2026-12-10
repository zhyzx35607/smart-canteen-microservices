package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderAgainServiceTest {

    @Mock OrderMapper orderMapper;
    @Mock OrderItemMapper orderItemMapper;
    @Mock MenuDishClient menuDishClient;
    @Mock MenuInventoryClient menuInventoryClient;

    private OrderAgainService service() {
        return new OrderAgainService(orderMapper, orderItemMapper, menuDishClient, menuInventoryClient);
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
        currentInventory.setOnTodayMenu(true);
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
        currentInventory.setOnTodayMenu(true);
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
    @DisplayName("复购预览区分未列入今日菜单与售罄")
    void previewMarksDishMissingFromTodayMenu() {
        Order order = new Order();
        order.setId(91L);
        order.setUserId(42L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        OrderItem ordered = new OrderItem();
        ordered.setId(7L);
        ordered.setDishId(9L);
        ordered.setDishNameSnapshot("酸辣土豆丝");
        ordered.setUnitPrice(1200);
        ordered.setQuantity(1);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(ordered));

        MenuDishClient.DishInfo currentDish = new MenuDishClient.DishInfo();
        currentDish.setId(9L);
        currentDish.setMerchantId(2L);
        currentDish.setName("酸辣土豆丝");
        currentDish.setPriceCents(1200);
        currentDish.setOnShelf(1);
        when(menuDishClient.getDish(9L)).thenReturn(Result.success(currentDish));
        MenuInventoryClient.InventoryInfo currentInventory = new MenuInventoryClient.InventoryInfo();
        currentInventory.setStockLeft(0);
        currentInventory.setAvailable(false);
        currentInventory.setSoldOut(false);
        currentInventory.setOnTodayMenu(false);
        when(menuInventoryClient.getInventory(9L)).thenReturn(Result.success(currentInventory));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("NOT_IN_TODAY_MENU", item.getAvailabilityStatus());
        assertEquals("当前菜单中没有该菜品", item.getReason());
        assertEquals(0, item.getSelectedQuantity());
        verify(orderMapper, never()).insert(any());
    }

    @Test
    @DisplayName("已停售菜品优先提示下架，即使今日菜单也未收录")
    void previewPrioritizesDiscontinuedStatusOverMissingTodayMenu() {
        Order order = new Order();
        order.setId(91L);
        order.setUserId(42L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        OrderItem ordered = new OrderItem();
        ordered.setId(8L);
        ordered.setDishId(10L);
        ordered.setDishNameSnapshot("停售信息测试菜");
        ordered.setUnitPrice(1200);
        ordered.setQuantity(1);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(ordered));

        MenuDishClient.DishInfo currentDish = new MenuDishClient.DishInfo();
        currentDish.setId(10L);
        currentDish.setMerchantId(2L);
        currentDish.setName("停售信息测试菜");
        currentDish.setPriceCents(1200);
        currentDish.setOnShelf(0);
        when(menuDishClient.getDish(10L)).thenReturn(Result.success(currentDish));
        MenuInventoryClient.InventoryInfo currentInventory = new MenuInventoryClient.InventoryInfo();
        currentInventory.setStockLeft(0);
        currentInventory.setAvailable(false);
        currentInventory.setSoldOut(false);
        currentInventory.setOnTodayMenu(false);
        when(menuInventoryClient.getInventory(10L)).thenReturn(Result.success(currentInventory));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("NOT_ON_SALE", item.getAvailabilityStatus());
        assertEquals("菜品已停售", item.getReason());
        assertEquals(0, item.getSelectedQuantity());
        verify(orderMapper, never()).insert(any());
    }

    @Test
    @DisplayName("复购预览不能读取其他账号的历史订单")
    void previewHidesAnOrderOwnedByAnotherAccount() {
        when(orderMapper.selectOne(any())).thenReturn(null);

        assertThrows(BusinessException.class, () -> service().previewOrderAgain(42L, 91L));
        verifyNoInteractions(orderItemMapper, menuDishClient, menuInventoryClient);
    }
}
