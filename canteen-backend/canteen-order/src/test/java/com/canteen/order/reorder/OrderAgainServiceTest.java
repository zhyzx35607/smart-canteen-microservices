package com.canteen.order.reorder;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import feign.FeignException;
import feign.Request;
import feign.Response;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.nio.charset.StandardCharsets;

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

    @ParameterizedTest
    @CsvSource({"4, 3, 1", "150, 60, 40"})
    @DisplayName("同一菜品多行按原顺序共享库存和百份上限，保留每行及菜品总库存")
    void previewSharesDishLimitAcrossLines(int stock, int quantityPerLine, int secondSelection) {
        Order order = new Order();
        order.setId(91L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        var lines = new ArrayList<OrderItem>();
        for (long id : List.of(5L, 6L, 7L)) {
            var line = new OrderItem();
            line.setId(id);
            line.setDishId(7L);
            line.setQuantity(quantityPerLine);
            lines.add(line);
        }
        when(orderItemMapper.selectList(any())).thenReturn(lines);
        var dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(2L);
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));
        var inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(stock);
        inventory.setOnTodayMenu(true);
        inventory.setAvailable(true);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));

        var items = service().previewOrderAgain(42L, 91L).getItems();

        assertEquals(List.of(5L, 6L, 7L), items.stream().map(OrderAgainVO.Item::getSourceOrderItemId).toList());
        assertEquals(List.of(quantityPerLine, secondSelection, 0),
                items.stream().map(OrderAgainVO.Item::getSelectedQuantity).toList());
        items.forEach(item -> assertEquals(stock, item.getStockLeft()));
        verify(menuDishClient).getDish(7L);
        verify(menuInventoryClient).getInventory(7L);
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
    @DisplayName("已删除菜品保留订单快照且无法复购")
    void previewUsesOrderSnapshotForDeletedDish() {
        stubHistoricalDish(11L, "过往菜单菜品");
        when(menuDishClient.getDish(11L)).thenReturn(Result.fail(ResultCode.MENU_DISH_NOT_FOUND));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertEquals("过往菜单菜品", item.getDishName());
        assertEquals(1800, item.getOriginalPriceCents());
        assertEquals(2, item.getOriginalQuantity());
        assertNull(item.getCurrentPriceCents());
        assertFalse(item.getPriceChanged());
        assertFalse(item.getAvailable());
        assertEquals("DISCONTINUED", item.getAvailabilityStatus());
        assertEquals("菜品已下架或已删除", item.getReason());
        assertEquals(0, item.getStockLeft());
        assertEquals(0, item.getSelectedQuantity());
        verifyNoInteractions(menuInventoryClient);
    }

    @ParameterizedTest(name = "{3}")
    @CsvSource("2, false, OUT_OF_SUPPLY_WINDOW, 当前不在供应时段")
    @DisplayName("有库存的菜品也必须属于原窗口且在供应时段内")
    void previewBlocksDishAfterWindowChangeOrOutsideSupplyHours(long merchantId, boolean inSupplyWindow,
                                                               String status, String reason) {
        stubHistoricalDish(11L, "白切鸡");
        var dish = new MenuDishClient.DishInfo();
        dish.setId(11L);
        dish.setMerchantId(merchantId);
        dish.setPriceCents(1800);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(11L)).thenReturn(Result.success(dish));
        var inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setOnTodayMenu(true);
        inventory.setStockLeft(5);
        inventory.setSoldOut(false);
        inventory.setAvailable(inSupplyWindow);
        when(menuInventoryClient.getInventory(11L)).thenReturn(Result.success(inventory));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals(status, item.getAvailabilityStatus());
        assertEquals(reason, item.getReason());
        assertEquals(5, item.getStockLeft());
        assertEquals(0, item.getSelectedQuantity());
    }

    @Test
    @DisplayName("菜品更换窗口后不可复购且不查询库存")
    void previewRejectsDishMovedToAnotherMerchantBeforeInventoryLookup() {
        stubHistoricalDish(11L, "白切鸡");
        var dish = new MenuDishClient.DishInfo();
        dish.setId(11L);
        dish.setMerchantId(3L);
        dish.setPriceCents(1800);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(11L)).thenReturn(Result.success(dish));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("NOT_ON_SALE", item.getAvailabilityStatus());
        assertEquals("菜品已不属于原窗口", item.getReason());
        assertEquals(0, item.getStockLeft());
        assertEquals(0, item.getSelectedQuantity());
        verifyNoInteractions(menuInventoryClient);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(ints = {0, -1})
    @DisplayName("当前菜品价格缺失或非正数时不可复购")
    void previewRejectsDishWithInvalidCurrentPrice(Integer priceCents) {
        stubHistoricalDish(11L, "白切鸡");
        var dish = new MenuDishClient.DishInfo();
        dish.setId(11L);
        dish.setMerchantId(2L);
        dish.setPriceCents(priceCents);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(11L)).thenReturn(Result.success(dish));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("INVALID_PRICE", item.getAvailabilityStatus());
        assertEquals("当前菜品价格无效，暂不可购买", item.getReason());
        assertEquals(0, item.getStockLeft());
        assertEquals(0, item.getSelectedQuantity());
        verifyNoInteractions(menuInventoryClient);
    }

    @Test
    @DisplayName("今日菜单标记缺失时不可复购")
    void previewRejectsDishWithoutTodayMenuFlag() {
        stubHistoricalDish(11L, "白切鸡");
        var dish = new MenuDishClient.DishInfo();
        dish.setId(11L);
        dish.setMerchantId(2L);
        dish.setPriceCents(1800);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(11L)).thenReturn(Result.success(dish));
        var inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setOnTodayMenu(null);
        inventory.setStockLeft(5);
        inventory.setSoldOut(false);
        inventory.setAvailable(true);
        when(menuInventoryClient.getInventory(11L)).thenReturn(Result.success(inventory));

        var item = service().previewOrderAgain(42L, 91L).getItems().get(0);

        assertFalse(item.getAvailable());
        assertEquals("NOT_IN_TODAY_MENU", item.getAvailabilityStatus());
        assertEquals("当前菜单中没有该菜品", item.getReason());
        assertEquals(0, item.getStockLeft());
        assertEquals(0, item.getSelectedQuantity());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(longs = {0L, -1L})
    @DisplayName("复购预览拒绝缺失或无效的订单标识")
    void previewRejectsInvalidOrderBeforeQueryingOrders(Long orderId) {
        var forbidden = assertThrows(BusinessException.class, () -> service().previewOrderAgain(42L, orderId));

        assertEquals(ResultCode.ORDER_NOT_FOUND.getCode(), forbidden.getCode());
        verifyNoInteractions(orderMapper, orderItemMapper, menuDishClient, menuInventoryClient);
    }

    @Test
    @DisplayName("菜品服务非四百异常映射为网关不可用")
    void previewMapsDishFeignFailureToGatewayUnavailable() {
        stubHistoricalDish(11L, "白切鸡");
        when(menuDishClient.getDish(11L)).thenThrow(feignFailure());

        var unavailable = assertThrows(BusinessException.class,
                () -> service().previewOrderAgain(42L, 91L));

        assertEquals(ResultCode.GATEWAY_SERVICE_UNAVAILABLE.getCode(), unavailable.getCode());
        verifyNoInteractions(menuInventoryClient);
    }

    @Test
    @DisplayName("库存服务非四百异常映射为网关不可用")
    void previewMapsInventoryFeignFailureToGatewayUnavailable() {
        stubHistoricalDish(11L, "白切鸡");
        var dish = new MenuDishClient.DishInfo();
        dish.setId(11L);
        dish.setMerchantId(2L);
        dish.setPriceCents(1800);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(11L)).thenReturn(Result.success(dish));
        when(menuInventoryClient.getInventory(11L)).thenThrow(feignFailure());

        var unavailable = assertThrows(BusinessException.class,
                () -> service().previewOrderAgain(42L, 91L));

        assertEquals(ResultCode.GATEWAY_SERVICE_UNAVAILABLE.getCode(), unavailable.getCode());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(longs = {0L, -1L})
    @DisplayName("复购预览拒绝缺失或无效的账号标识")
    void previewRejectsInvalidUserBeforeQueryingOrders(Long userId) {
        var forbidden = assertThrows(BusinessException.class, () -> service().previewOrderAgain(userId, 91L));

        assertEquals(ResultCode.GATEWAY_AUTH_FAILED.getCode(), forbidden.getCode());
        verifyNoInteractions(orderMapper, orderItemMapper, menuDishClient, menuInventoryClient);
    }

    private void stubHistoricalDish(long dishId, String dishName) {
        var order = new Order();
        order.setId(91L);
        order.setUserId(42L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        var ordered = new OrderItem();
        ordered.setId(8L);
        ordered.setDishId(dishId);
        ordered.setDishNameSnapshot(dishName);
        ordered.setUnitPrice(1800);
        ordered.setQuantity(2);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(ordered));
    }

    private FeignException feignFailure() {
        var request = Request.create(Request.HttpMethod.GET, "http://menu-service/test",
                Collections.emptyMap(), new byte[0], StandardCharsets.UTF_8);
        var response = Response.builder().status(503).request(request).build();
        return FeignException.errorStatus("menu-service", response);
    }
}
