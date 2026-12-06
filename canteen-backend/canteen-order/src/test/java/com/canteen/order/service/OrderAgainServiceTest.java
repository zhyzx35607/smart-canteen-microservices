package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.mapper.FavoriteDishMapper;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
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

    @Mock FavoriteDishMapper favoriteDishMapper;
    @Mock OrderMapper orderMapper;
    @Mock OrderItemMapper orderItemMapper;
    @Mock MenuDishClient menuDishClient;
    @Mock MenuInventoryClient menuInventoryClient;

    private OrderAgainService service() {
        return new OrderAgainService(favoriteDishMapper, orderMapper, orderItemMapper,
                menuDishClient, menuInventoryClient);
    }

    @Test
    void previewUsesCurrentPriceAndCapsQuantityAtCurrentStock() {
        Order order = new Order();
        order.setId(91L);
        order.setUserId(42L);
        order.setMerchantId(2L);
        when(orderMapper.selectOne(any())).thenReturn(order);
        OrderItem ordered = new OrderItem();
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
        assertEquals(3, result.getItems().get(0).getOriginalQuantity());
        assertEquals(1, result.getItems().get(0).getSelectedQuantity());
        assertEquals(1, result.getItems().get(0).getStockLeft());
        verify(orderMapper, never()).insert(any());
    }

    @Test
    void previewHidesAnOrderOwnedByAnotherAccount() {
        when(orderMapper.selectOne(any())).thenReturn(null);

        assertThrows(BusinessException.class, () -> service().previewOrderAgain(42L, 91L));
        verifyNoInteractions(orderItemMapper, menuDishClient, menuInventoryClient);
    }
}
