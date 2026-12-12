package com.canteen.order.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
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
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class GroupCartService {

    private static final Duration CART_LIFETIME = Duration.ofHours(24);
    private static final String CODE_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    private static final int CODE_INSERT_ATTEMPTS = 5;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final GroupCartMapper groupCartMapper;
    private final GroupCartMemberMapper groupCartMemberMapper;
    private final GroupCartItemMapper groupCartItemMapper;
    private final MenuDishClient menuDishClient;
    private final MenuInventoryClient menuInventoryClient;
    private final MenuMerchantClient menuMerchantClient;
    private final OrderService orderService;
    private final Clock clock;

    @Transactional
    public GroupCartVO create(Long userId, Long merchantId) {
        requireUser(userId);
        requireData(menuMerchantClient.getMerchant(merchantId), ResultCode.MENU_MERCHANT_NOT_FOUND);

        LocalDateTime now = LocalDateTime.now(clock);
        GroupCart cart = new GroupCart();
        cart.setCode(nextCode());
        cart.setMerchantId(merchantId);
        cart.setCreatorUserId(userId);
        cart.setStatus(GroupCart.STATUS_OPEN);
        cart.setCreatedAt(now);
        cart.setExpiresAt(now.plus(CART_LIFETIME));
        cart.setTotalCents(0);
        for (int attempt = 0; ; attempt++) {
            try {
                groupCartMapper.insert(cart);
                break;
            } catch (DuplicateKeyException duplicate) {
                if (attempt + 1 >= CODE_INSERT_ATTEMPTS) {
                    throw duplicate;
                }
                cart.setCode(nextCode());
            }
        }

        GroupCartMember creator = new GroupCartMember();
        creator.setCartId(cart.getId());
        creator.setUserId(userId);
        creator.setIsCreator(true);
        creator.setStatus(GroupCartMember.STATUS_ACTIVE);
        creator.setJoinedAt(now);
        creator.setSubtotalCents(0);
        groupCartMemberMapper.insert(creator);
        return toVO(cart);
    }

    @Transactional
    public GroupCartVO get(String code, Long userId) {
        GroupCart cart = requireCart(code, true);
        refreshExpiry(cart);
        requireActiveMember(cart.getId(), userId);
        return toVO(cart);
    }

    @Transactional
    public GroupCartVO join(String code, Long userId) {
        requireUser(userId);
        GroupCart cart = requireCart(code, true);
        requireOpen(cart);
        GroupCartMember member = groupCartMemberMapper.lockByCartAndUser(cart.getId(), userId);
        if (member == null) {
            member = new GroupCartMember();
            member.setCartId(cart.getId());
            member.setUserId(userId);
            member.setIsCreator(false);
            member.setStatus(GroupCartMember.STATUS_ACTIVE);
            member.setJoinedAt(LocalDateTime.now(clock));
            member.setSubtotalCents(0);
            groupCartMemberMapper.insert(member);
        } else if (!GroupCartMember.STATUS_ACTIVE.equals(member.getStatus())) {
            member.setStatus(GroupCartMember.STATUS_ACTIVE);
            member.setJoinedAt(LocalDateTime.now(clock));
            member.setLeftAt(null);
            member.setSubtotalCents(0);
            groupCartMemberMapper.updateById(member);
        }
        return toVO(cart);
    }

    @Transactional
    public GroupCartVO leave(String code, Long userId) {
        GroupCart cart = requireCart(code, true);
        requireOpen(cart);
        GroupCartMember member = requireMember(cart.getId(), userId);
        if (GroupCartMember.STATUS_ACTIVE.equals(member.getStatus())) {
            groupCartItemMapper.delete(new LambdaQueryWrapper<GroupCartItem>()
                    .eq(GroupCartItem::getCartId, cart.getId())
                    .eq(GroupCartItem::getMemberId, member.getId()));
            member.setStatus(GroupCartMember.STATUS_LEFT);
            member.setLeftAt(LocalDateTime.now(clock));
            member.setSubtotalCents(0);
            groupCartMemberMapper.updateById(member);
            recalculateTotals(cart);
        }
        return toVO(cart);
    }

    @Transactional
    public GroupCartVO addItem(String code, Long userId, GroupCartItemRequest request) {
        GroupCart cart = requireCart(code, true);
        requireOpen(cart);
        GroupCartMember member = requireActiveMember(cart.getId(), userId);
        MenuDishClient.DishInfo dish = validateDishAndStock(cart, request.getDishId(), request.getQuantity(), null);

        GroupCartItem item = new GroupCartItem();
        item.setCartId(cart.getId());
        item.setMemberId(member.getId());
        item.setDishId(dish.getId());
        item.setDishName(dish.getName());
        item.setUnitPriceCents(dish.getPriceCents());
        item.setQuantity(request.getQuantity());
        item.setNote(normalizeNote(request.getNote()));
        item.setLineTotalCents(Math.multiplyExact(dish.getPriceCents(), request.getQuantity()));
        groupCartItemMapper.insert(item);
        recalculateTotals(cart);
        return toVO(cart);
    }

    @Transactional
    public GroupCartVO updateItem(String code, Long userId, Long itemId, GroupCartItemRequest request) {
        GroupCart cart = requireCart(code, true);
        requireOpen(cart);
        GroupCartMember member = requireActiveMember(cart.getId(), userId);
        GroupCartItem item = groupCartItemMapper.selectById(itemId);
        if (item == null || !Objects.equals(item.getCartId(), cart.getId())
                || !Objects.equals(item.getMemberId(), member.getId())) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        MenuDishClient.DishInfo dish = validateDishAndStock(cart, request.getDishId(), request.getQuantity(), item.getId());
        item.setDishId(dish.getId());
        item.setDishName(dish.getName());
        item.setUnitPriceCents(dish.getPriceCents());
        item.setQuantity(request.getQuantity());
        item.setNote(normalizeNote(request.getNote()));
        item.setLineTotalCents(Math.multiplyExact(dish.getPriceCents(), request.getQuantity()));
        groupCartItemMapper.updateById(item);
        recalculateTotals(cart);
        return toVO(cart);
    }

    @Transactional
    public List<GroupCartVO.Item> getMemberItems(String code, Long authenticatedUserId, Long targetUserId) {
        GroupCart cart = requireCart(code, true);
        refreshExpiry(cart);
        requireActiveMember(cart.getId(), authenticatedUserId);
        GroupCartMember target = groupCartMemberMapper.selectOne(new LambdaQueryWrapper<GroupCartMember>()
                .eq(GroupCartMember::getCartId, cart.getId())
                .eq(GroupCartMember::getUserId, targetUserId));
        if (target == null) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        return groupCartItemMapper.selectList(new LambdaQueryWrapper<GroupCartItem>()
                        .eq(GroupCartItem::getCartId, cart.getId())
                        .eq(GroupCartItem::getMemberId, target.getId())
                        .orderByAsc(GroupCartItem::getId))
                .stream().map(this::toItemVO).toList();
    }

    @Transactional
    public OrderVO submit(String code, Long userId, String pickupWindow) {
        GroupCart cart = requireCart(code, true);
        refreshExpiry(cart);
        if (GroupCart.STATUS_SUBMITTED.equals(cart.getStatus())) {
            if (!Objects.equals(cart.getCreatorUserId(), userId)) {
                throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
            }
            return orderService.getOrderDetail(cart.getSubmittedOrderId());
        }
        requireOpen(cart);
        if (!Objects.equals(cart.getCreatorUserId(), userId)) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        requireActiveMember(cart.getId(), userId);

        List<GroupCartItem> activeItems = activeItems(cart.getId());
        if (activeItems.isEmpty()) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "购物车中没有商品");
        }
        PlaceOrderRequest placeOrderRequest = new PlaceOrderRequest();
        placeOrderRequest.setMerchantId(cart.getMerchantId());
        placeOrderRequest.setPickupWindow(pickupWindow);
        placeOrderRequest.setItems(activeItems.stream().map(item -> {
            PlaceOrderRequest.OrderItemDTO orderItem = new PlaceOrderRequest.OrderItemDTO();
            orderItem.setDishId(item.getDishId());
            orderItem.setQuantity(item.getQuantity());
            orderItem.setNote(item.getNote());
            return orderItem;
        }).toList());

        OrderVO order = orderService.placeOrder(userId, placeOrderRequest, "group-cart-" + cart.getId());
        syncItemsToCommittedOrder(cart, order);
        cart.setStatus(GroupCart.STATUS_SUBMITTED);
        cart.setSubmittedOrderId(order.getId());
        groupCartMapper.updateById(cart);
        return order;
    }

    private void syncItemsToCommittedOrder(GroupCart cart, OrderVO order) {
        if (order == null || order.getTotalCents() == null || order.getItems() == null) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "正式订单明细无效");
        }
        Map<Long, OrderVO.OrderItemVO> orderItemsByDish = new HashMap<>();
        for (OrderVO.OrderItemVO orderItem : order.getItems()) {
            if (orderItem.getDishId() != null) {
                orderItemsByDish.putIfAbsent(orderItem.getDishId(), orderItem);
            }
        }
        for (GroupCartItem item : activeItems(cart.getId())) {
            OrderVO.OrderItemVO orderItem = orderItemsByDish.get(item.getDishId());
            if (orderItem == null || orderItem.getUnitPrice() == null) {
                throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "正式订单明细与拼单不一致");
            }
            item.setUnitPriceCents(orderItem.getUnitPrice());
            item.setLineTotalCents(Math.multiplyExact(orderItem.getUnitPrice(), item.getQuantity()));
            if (orderItem.getDishNameSnapshot() != null) {
                item.setDishName(orderItem.getDishNameSnapshot());
            }
            groupCartItemMapper.updateById(item);
        }
        recalculateTotals(cart);
        if (!Objects.equals(cart.getTotalCents(), order.getTotalCents())) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "正式订单金额与拼单金额不一致");
        }
    }

    private GroupCart requireCart(String code, boolean lock) {
        GroupCart cart = lock ? groupCartMapper.lockByCode(code) : groupCartMapper.selectOne(
                new LambdaQueryWrapper<GroupCart>().eq(GroupCart::getCode, code));
        if (cart == null) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        return cart;
    }

    private GroupCartMember requireActiveMember(Long cartId, Long userId) {
        GroupCartMember member = requireMember(cartId, userId);
        if (!GroupCartMember.STATUS_ACTIVE.equals(member.getStatus())) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return member;
    }

    private GroupCartMember requireMember(Long cartId, Long userId) {
        GroupCartMember member = groupCartMemberMapper.lockByCartAndUser(cartId, userId);
        if (member == null) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
        return member;
    }

    private void requireOpen(GroupCart cart) {
        refreshExpiry(cart);
        if (GroupCart.STATUS_EXPIRED.equals(cart.getStatus())) {
            throw new BusinessException(ResultCode.ORDER_EXPIRED, "拼单已过期");
        }
        if (!GroupCart.STATUS_OPEN.equals(cart.getStatus())) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "拼单已提交，不可修改");
        }
    }

    private void refreshExpiry(GroupCart cart) {
        if (GroupCart.STATUS_OPEN.equals(cart.getStatus()) && !LocalDateTime.now(clock).isBefore(cart.getExpiresAt())) {
            cart.setStatus(GroupCart.STATUS_EXPIRED);
            groupCartMapper.updateById(cart);
        }
    }

    private MenuDishClient.DishInfo validateDishAndStock(GroupCart cart, Long dishId, Integer quantity,
                                                          Long excludedItemId) {
        MenuDishClient.DishInfo dish = requireData(menuDishClient.getDish(dishId), ResultCode.MENU_DISH_NOT_FOUND);
        if (dish.getMerchantId() != null && !Objects.equals(dish.getMerchantId(), cart.getMerchantId())) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        if (!Integer.valueOf(1).equals(dish.getOnShelf())) {
            throw new BusinessException(ResultCode.MENU_DISH_OFF_SHELF);
        }
        if (dish.getPriceCents() == null || dish.getPriceCents() < 0) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        MenuInventoryClient.InventoryInfo inventory = requireData(menuInventoryClient.getInventory(dishId),
                ResultCode.MENU_DISH_NOT_FOUND);
        LocalTime now = LocalTime.now(clock);
        boolean outsideWindow = inventory.getAvailabilityFrom() != null && now.isBefore(inventory.getAvailabilityFrom())
                || inventory.getAvailabilityUntil() != null && !now.isBefore(inventory.getAvailabilityUntil());
        if (Boolean.TRUE.equals(inventory.getSoldOut()) || inventory.getStockLeft() == null
                || !Boolean.TRUE.equals(inventory.getAvailable()) || outsideWindow) {
            throw new BusinessException(ResultCode.MENU_STOCK_INSUFFICIENT, "菜品已售罄或当前不在供应时段");
        }

        int inCart = activeItems(cart.getId()).stream()
                .filter(item -> Objects.equals(item.getDishId(), dishId))
                .filter(item -> !Objects.equals(item.getId(), excludedItemId))
                .mapToInt(GroupCartItem::getQuantity).sum();
        if ((long) inCart + quantity > inventory.getStockLeft()) {
            throw new BusinessException(ResultCode.MENU_STOCK_INSUFFICIENT, "拼单菜品数量超过当前库存");
        }
        return dish;
    }

    private List<GroupCartItem> activeItems(Long cartId) {
        List<Long> activeMemberIds = groupCartMemberMapper.selectList(new LambdaQueryWrapper<GroupCartMember>()
                        .eq(GroupCartMember::getCartId, cartId)
                        .eq(GroupCartMember::getStatus, GroupCartMember.STATUS_ACTIVE))
                .stream().map(GroupCartMember::getId).toList();
        if (activeMemberIds.isEmpty()) {
            return List.of();
        }
        return groupCartItemMapper.selectList(new LambdaQueryWrapper<GroupCartItem>()
                .eq(GroupCartItem::getCartId, cartId)
                .in(GroupCartItem::getMemberId, activeMemberIds));
    }

    private void recalculateTotals(GroupCart cart) {
        List<GroupCartMember> members = groupCartMemberMapper.selectList(new LambdaQueryWrapper<GroupCartMember>()
                .eq(GroupCartMember::getCartId, cart.getId()));
        Map<Long, Integer> subtotals = new HashMap<>();
        for (GroupCartItem item : activeItems(cart.getId())) {
            subtotals.merge(item.getMemberId(), item.getLineTotalCents(), Math::addExact);
        }
        int total = 0;
        for (GroupCartMember member : members) {
            int subtotal = GroupCartMember.STATUS_ACTIVE.equals(member.getStatus())
                    ? subtotals.getOrDefault(member.getId(), 0) : 0;
            member.setSubtotalCents(subtotal);
            groupCartMemberMapper.updateById(member);
            total = Math.addExact(total, subtotal);
        }
        cart.setTotalCents(total);
        groupCartMapper.updateById(cart);
    }

    private GroupCartVO toVO(GroupCart cart) {
        List<GroupCartMember> members = groupCartMemberMapper.selectList(new LambdaQueryWrapper<GroupCartMember>()
                .eq(GroupCartMember::getCartId, cart.getId())
                .orderByAsc(GroupCartMember::getJoinedAt)
                .orderByAsc(GroupCartMember::getId));
        Map<Long, List<GroupCartItem>> itemsByMember = groupCartItemMapper.selectList(new LambdaQueryWrapper<GroupCartItem>()
                        .eq(GroupCartItem::getCartId, cart.getId())
                        .orderByAsc(GroupCartItem::getId))
                .stream().collect(Collectors.groupingBy(GroupCartItem::getMemberId));
        GroupCartVO vo = new GroupCartVO();
        vo.setCode(cart.getCode());
        vo.setMerchantId(cart.getMerchantId());
        vo.setCreatorUserId(cart.getCreatorUserId());
        vo.setStatus(cart.getStatus());
        vo.setCreatedAt(cart.getCreatedAt());
        vo.setExpiresAt(cart.getExpiresAt());
        vo.setSubmittedOrderId(cart.getSubmittedOrderId());
        vo.setTotalCents(cart.getTotalCents());
        vo.setMembers(members.stream().map(member -> {
            GroupCartVO.Member memberVO = new GroupCartVO.Member();
            memberVO.setMemberId(member.getId());
            memberVO.setUserId(member.getUserId());
            memberVO.setIsCreator(member.getIsCreator());
            memberVO.setStatus(member.getStatus());
            memberVO.setJoinedAt(member.getJoinedAt());
            memberVO.setLeftAt(member.getLeftAt());
            memberVO.setSubtotalCents(member.getSubtotalCents());
            memberVO.setItems(itemsByMember.getOrDefault(member.getId(), List.of()).stream()
                    .map(this::toItemVO).toList());
            return memberVO;
        }).toList());
        return vo;
    }

    private GroupCartVO.Item toItemVO(GroupCartItem item) {
        GroupCartVO.Item vo = new GroupCartVO.Item();
        vo.setId(item.getId());
        vo.setDishId(item.getDishId());
        vo.setDishName(item.getDishName());
        vo.setUnitPriceCents(item.getUnitPriceCents());
        vo.setQuantity(item.getQuantity());
        vo.setNote(item.getNote());
        vo.setLineTotalCents(item.getLineTotalCents());
        return vo;
    }

    private String nextCode() {
        StringBuilder code = new StringBuilder(8);
        for (int index = 0; index < 8; index++) {
            code.append(CODE_CHARS.charAt(RANDOM.nextInt(CODE_CHARS.length())));
        }
        return code.toString();
    }

    private String normalizeNote(String note) {
        return note == null || note.isBlank() ? null : note.trim();
    }

    private void requireUser(Long userId) {
        if (userId == null || userId <= 0) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }

    private <T> T requireData(Result<T> response, ResultCode error) {
        if (response == null || response.getCode() != 0 || response.getData() == null) {
            throw new BusinessException(error);
        }
        return response.getData();
    }
}
