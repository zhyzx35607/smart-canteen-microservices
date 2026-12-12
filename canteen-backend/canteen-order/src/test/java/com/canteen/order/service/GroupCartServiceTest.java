package com.canteen.order.service;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.order.dto.GroupCartItemRequest;
import com.canteen.order.dto.GroupCartVO;
import com.canteen.order.dto.OrderVO;
import com.canteen.order.dto.PlaceOrderRequest;
import com.canteen.order.entity.GroupCart;
import com.canteen.order.entity.GroupCartItem;
import com.canteen.order.entity.GroupCartMember;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.feign.MenuMerchantClient;
import com.canteen.order.mapper.GroupCartItemMapper;
import com.canteen.order.mapper.GroupCartMapper;
import com.canteen.order.mapper.GroupCartMemberMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class GroupCartServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-12T12:00:00Z");

    @Mock GroupCartMapper groupCartMapper;
    @Mock GroupCartMemberMapper memberMapper;
    @Mock GroupCartItemMapper itemMapper;
    @Mock MenuDishClient dishClient;
    @Mock MenuInventoryClient inventoryClient;
    @Mock MenuMerchantClient merchantClient;
    @Mock OrderService orderService;

    private GroupCartService service;

    @BeforeEach
    void setUp() {
        service = new GroupCartService(groupCartMapper, memberMapper, itemMapper, dishClient, inventoryClient,
                merchantClient, orderService, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void getLocksCartBeforeRefreshingExpiry() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);

        service.get(cart.getCode(), member.getUserId());

        verify(groupCartMapper).lockByCode(cart.getCode());
        verify(groupCartMapper, never()).selectOne(any(Wrapper.class));
    }

    @Test
    void getMemberItemsLocksCartBeforeRefreshingExpiry() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);
        when(memberMapper.selectOne(any())).thenReturn(member);
        when(itemMapper.selectList(any())).thenReturn(List.of());

        service.getMemberItems(cart.getCode(), member.getUserId(), member.getUserId());

        verify(groupCartMapper).lockByCode(cart.getCode());
        verify(groupCartMapper, never()).selectOne(any(Wrapper.class));
    }

    @Test
    void leavingClearsItemsAndRejoiningReactivatesTheMember() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        GroupCartItem item = item(member, 2, 100);
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);
        when(memberMapper.selectList(any())).thenReturn(List.of(member));
        when(itemMapper.selectList(any())).thenReturn(List.of(item));

        service.leave(cart.getCode(), member.getUserId());

        assertEquals(GroupCartMember.STATUS_LEFT, member.getStatus());
        assertEquals(0, member.getSubtotalCents());
        verify(itemMapper).delete(any(Wrapper.class));

        clearInvocations(memberMapper);
        service.join(cart.getCode(), member.getUserId());

        assertEquals(GroupCartMember.STATUS_ACTIVE, member.getStatus());
        assertNull(member.getLeftAt());
        assertEquals(0, member.getSubtotalCents());
        verify(memberMapper).updateById(member);
    }

    @Test
    void soldOutDishCannotBeAdded() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);
        when(dishClient.getDish(2L)).thenReturn(Result.success(dish(100)));
        MenuInventoryClient.InventoryInfo inventory = inventory(10);
        inventory.setSoldOut(true);
        when(inventoryClient.getInventory(2L)).thenReturn(Result.success(inventory));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.addItem(cart.getCode(), member.getUserId(), itemRequest(2, 1)));

        assertEquals(ResultCode.MENU_STOCK_INSUFFICIENT.getCode(), error.getCode());
        verify(itemMapper, never()).insert(any(GroupCartItem.class));
    }

    @Test
    void aggregateCartQuantityCannotExceedCurrentStock() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        GroupCartItem existingItem = item(member, 2, 100);
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);
        when(memberMapper.selectList(any())).thenReturn(List.of(member));
        when(itemMapper.selectList(any())).thenReturn(List.of(existingItem));
        when(dishClient.getDish(2L)).thenReturn(Result.success(dish(100)));
        when(inventoryClient.getInventory(2L)).thenReturn(Result.success(inventory(3)));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.addItem(cart.getCode(), member.getUserId(), itemRequest(2, 2)));

        assertEquals(ResultCode.MENU_STOCK_INSUFFICIENT.getCode(), error.getCode());
        verify(itemMapper, never()).insert(any(GroupCartItem.class));
    }

    @Test
    void submitSynchronizesCartPriceToCommittedOrderAndThenMakesCartReadOnly() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        GroupCartItem item = item(member, 2, 100);
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);
        when(memberMapper.selectList(any())).thenReturn(List.of(member));
        when(itemMapper.selectList(any())).thenReturn(List.of(item));
        OrderVO committedOrder = new OrderVO();
        committedOrder.setId(72L);
        committedOrder.setTotalCents(260);
        OrderVO.OrderItemVO committedItem = new OrderVO.OrderItemVO();
        committedItem.setDishId(2L);
        committedItem.setDishNameSnapshot("Current dish name");
        committedItem.setUnitPrice(130);
        committedItem.setQuantity(2);
        committedOrder.setItems(List.of(committedItem));
        when(orderService.placeOrder(eq(member.getUserId()), any(PlaceOrderRequest.class), eq("group-cart-10")))
                .thenReturn(committedOrder);

        OrderVO result = service.submit(cart.getCode(), member.getUserId(), "12:30-13:00");

        assertSame(committedOrder, result);
        assertEquals(130, item.getUnitPriceCents());
        assertEquals(260, item.getLineTotalCents());
        assertEquals("Current dish name", item.getDishName());
        assertEquals(260, member.getSubtotalCents());
        assertEquals(260, cart.getTotalCents());
        assertEquals(GroupCart.STATUS_SUBMITTED, cart.getStatus());
        assertEquals(72L, cart.getSubmittedOrderId());
        verify(itemMapper).updateById(item);

        clearInvocations(groupCartMapper, memberMapper, itemMapper, orderService);
        GroupCartVO snapshot = service.get(cart.getCode(), member.getUserId());

        assertEquals(GroupCart.STATUS_SUBMITTED, snapshot.getStatus());
        assertEquals(72L, snapshot.getSubmittedOrderId());
        assertEquals(260, snapshot.getTotalCents());
        assertEquals(1, snapshot.getMembers().size());
        assertEquals(1, snapshot.getMembers().get(0).getItems().size());
        assertEquals("Current dish name", snapshot.getMembers().get(0).getItems().get(0).getDishName());
        assertEquals(2, snapshot.getMembers().get(0).getItems().get(0).getQuantity());
        verify(groupCartMapper).lockByCode(cart.getCode());
        verify(memberMapper).lockByCartAndUser(cart.getId(), member.getUserId());

        clearInvocations(groupCartMapper, memberMapper, itemMapper, orderService);
        assertOrderStatusIllegal(() -> service.join(cart.getCode(), 2L));
        assertOrderStatusIllegal(() -> service.leave(cart.getCode(), member.getUserId()));
        assertOrderStatusIllegal(() -> service.addItem(cart.getCode(), member.getUserId(), itemRequest(2, 1)));
        assertOrderStatusIllegal(() ->
                service.updateItem(cart.getCode(), member.getUserId(), item.getId(), itemRequest(2, 1)));

        verify(groupCartMapper, never()).updateById(any(GroupCart.class));
        verify(memberMapper, never()).insert(any(GroupCartMember.class));
        verify(memberMapper, never()).updateById(any(GroupCartMember.class));
        verify(memberMapper, never()).delete(any(Wrapper.class));
        verify(itemMapper, never()).insert(any(GroupCartItem.class));
        verify(itemMapper, never()).updateById(any(GroupCartItem.class));
        verify(itemMapper, never()).delete(any(Wrapper.class));
        verifyNoInteractions(orderService);
    }

    @Test
    void submitUsesMergedOrderLineToRecalculateAllSameDishCartItems() {
        GroupCart cart = openCart();
        GroupCartMember creator = activeMember();
        GroupCartMember member = new GroupCartMember();
        member.setId(101L);
        member.setCartId(cart.getId());
        member.setUserId(2L);
        member.setIsCreator(false);
        member.setStatus(GroupCartMember.STATUS_ACTIVE);
        member.setJoinedAt(creator.getJoinedAt());
        member.setSubtotalCents(300);
        GroupCartItem creatorItem = item(creator, 2, 100);
        GroupCartItem memberItem = item(member, 3, 100);
        memberItem.setId(201L);

        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), creator.getUserId())).thenReturn(creator);
        when(memberMapper.selectList(any())).thenReturn(List.of(creator, member));
        when(itemMapper.selectList(any())).thenReturn(List.of(creatorItem, memberItem));
        OrderVO committedOrder = new OrderVO();
        committedOrder.setId(73L);
        committedOrder.setTotalCents(650);
        OrderVO.OrderItemVO mergedItem = new OrderVO.OrderItemVO();
        mergedItem.setDishId(2L);
        mergedItem.setDishNameSnapshot("Current dish name");
        mergedItem.setUnitPrice(130);
        mergedItem.setQuantity(5);
        committedOrder.setItems(List.of(mergedItem));
        when(orderService.placeOrder(eq(creator.getUserId()), any(PlaceOrderRequest.class), eq("group-cart-10")))
                .thenReturn(committedOrder);

        service.submit(cart.getCode(), creator.getUserId(), "12:30-13:00");

        assertEquals(260, creatorItem.getLineTotalCents());
        assertEquals(390, memberItem.getLineTotalCents());
        assertEquals(260, creator.getSubtotalCents());
        assertEquals(390, member.getSubtotalCents());
        assertEquals(650, cart.getTotalCents());
        verify(orderService).placeOrder(eq(creator.getUserId()), argThat(request ->
                request.getItems().size() == 2
                        && request.getItems().stream().mapToInt(PlaceOrderRequest.OrderItemDTO::getQuantity).sum() == 5),
                eq("group-cart-10"));
    }

    @Test
    void duplicateSubmitReturnsExistingOrderWithoutPlacingAnotherOrder() {
        GroupCart cart = openCart();
        cart.setStatus(GroupCart.STATUS_SUBMITTED);
        cart.setSubmittedOrderId(72L);
        OrderVO existingOrder = new OrderVO();
        existingOrder.setId(72L);
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(orderService.getOrderDetail(72L)).thenReturn(existingOrder);

        OrderVO result = service.submit(cart.getCode(), cart.getCreatorUserId(), "12:30-13:00");

        assertSame(existingOrder, result);
        verify(orderService).getOrderDetail(72L);
        verify(orderService, never()).placeOrder(anyLong(), any(), anyString());
    }

    @Test
    void inventoryRaceDuringFormalOrderPlacementDoesNotSubmitCart() {
        GroupCart cart = openCart();
        GroupCartMember member = activeMember();
        GroupCartItem item = item(member, 2, 100);
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);
        when(memberMapper.lockByCartAndUser(cart.getId(), member.getUserId())).thenReturn(member);
        when(memberMapper.selectList(any())).thenReturn(List.of(member));
        when(itemMapper.selectList(any())).thenReturn(List.of(item));
        when(orderService.placeOrder(eq(member.getUserId()), any(PlaceOrderRequest.class), eq("group-cart-10")))
                .thenThrow(new BusinessException(ResultCode.MENU_STOCK_INSUFFICIENT));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.submit(cart.getCode(), member.getUserId(), "12:30-13:00"));

        assertEquals(ResultCode.MENU_STOCK_INSUFFICIENT.getCode(), error.getCode());
        assertEquals(GroupCart.STATUS_OPEN, cart.getStatus());
        assertNull(cart.getSubmittedOrderId());
        verify(groupCartMapper, never()).updateById(any(GroupCart.class));
    }

    @Test
    void expiredCartCannotBeSubmitted() {
        GroupCart cart = openCart();
        cart.setExpiresAt(LocalDateTime.ofInstant(NOW, ZoneOffset.UTC).minusSeconds(1));
        when(groupCartMapper.lockByCode(cart.getCode())).thenReturn(cart);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.submit(cart.getCode(), cart.getCreatorUserId(), "12:30-13:00"));

        assertEquals(ResultCode.ORDER_EXPIRED.getCode(), error.getCode());
        assertEquals(GroupCart.STATUS_EXPIRED, cart.getStatus());
        verify(orderService, never()).placeOrder(anyLong(), any(), anyString());
    }

    private GroupCart openCart() {
        GroupCart cart = new GroupCart();
        cart.setId(10L);
        cart.setCode("ABCD2345");
        cart.setMerchantId(1L);
        cart.setCreatorUserId(1L);
        cart.setStatus(GroupCart.STATUS_OPEN);
        cart.setCreatedAt(LocalDateTime.ofInstant(NOW, ZoneOffset.UTC));
        cart.setExpiresAt(LocalDateTime.ofInstant(NOW, ZoneOffset.UTC).plusHours(24));
        cart.setTotalCents(200);
        return cart;
    }

    private GroupCartMember activeMember() {
        GroupCartMember member = new GroupCartMember();
        member.setId(100L);
        member.setCartId(10L);
        member.setUserId(1L);
        member.setIsCreator(true);
        member.setStatus(GroupCartMember.STATUS_ACTIVE);
        member.setJoinedAt(LocalDateTime.ofInstant(NOW, ZoneOffset.UTC));
        member.setSubtotalCents(200);
        return member;
    }

    private GroupCartItem item(GroupCartMember member, int quantity, int unitPrice) {
        GroupCartItem item = new GroupCartItem();
        item.setId(200L);
        item.setCartId(10L);
        item.setMemberId(member.getId());
        item.setDishId(2L);
        item.setDishName("Old dish name");
        item.setUnitPriceCents(unitPrice);
        item.setQuantity(quantity);
        item.setLineTotalCents(unitPrice * quantity);
        return item;
    }

    private MenuDishClient.DishInfo dish(int priceCents) {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(2L);
        dish.setMerchantId(1L);
        dish.setName("Current dish name");
        dish.setPriceCents(priceCents);
        dish.setOnShelf(1);
        return dish;
    }

    private MenuInventoryClient.InventoryInfo inventory(int stockLeft) {
        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(stockLeft);
        inventory.setSoldOut(false);
        inventory.setAvailable(true);
        return inventory;
    }

    private GroupCartItemRequest itemRequest(long dishId, int quantity) {
        GroupCartItemRequest request = new GroupCartItemRequest();
        request.setDishId(dishId);
        request.setQuantity(quantity);
        return request;
    }

    private void assertOrderStatusIllegal(Runnable operation) {
        BusinessException error = assertThrows(BusinessException.class, operation::run);
        assertEquals(ResultCode.ORDER_STATUS_ILLEGAL.getCode(), error.getCode());
    }
}
