package com.canteen.order.reorder;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import feign.FeignException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Objects;

@Service
@RequiredArgsConstructor
public class OrderAgainService {

    private final OrderMapper orderMapper;
    private final OrderItemMapper orderItemMapper;
    private final MenuDishClient menuDishClient;
    private final MenuInventoryClient menuInventoryClient;

    public OrderAgainVO previewOrderAgain(Long userId, Long orderId) {
        requireUser(userId);
        requireOrderId(orderId);
        Order order = orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                .eq(Order::getId, orderId)
                .eq(Order::getUserId, userId));
        if (order == null) throw new BusinessException(ResultCode.ORDER_NOT_FOUND);

        List<OrderItem> orderItems = orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>()
                .eq(OrderItem::getOrderId, orderId)
                .orderByAsc(OrderItem::getId));
        var orderedItems = new ArrayList<OrderAgainVO.Item>(orderItems.size());
        var previews = new HashMap<Long, DishPreview>();
        for (OrderItem orderItem : orderItems) {
            long dishId = orderItem.getDishId();
            var preview = previews.computeIfAbsent(dishId, id -> {
                var currentDish = getDish(id);
                return new DishPreview(currentDish, currentAvailability(currentDish, order.getMerchantId()));
            });
            var dish = preview.dish;
            String name = dish != null && dish.getName() != null && !dish.getName().isBlank()
                    ? dish.getName() : orderItem.getDishNameSnapshot() == null
                    ? "已下架菜品" : orderItem.getDishNameSnapshot();
            var availability = preview.availability;
            Integer currentPrice = dish == null ? null : dish.getPriceCents();
            Integer originalPrice = orderItem.getUnitPrice();
            int originalQuantity = orderItem.getQuantity() == null ? 0 : orderItem.getQuantity();

            OrderAgainVO.Item item = new OrderAgainVO.Item();
            item.setSourceOrderItemId(orderItem.getId());
            item.setDishId(dishId);
            item.setDishName(name);
            item.setOriginalPriceCents(originalPrice);
            item.setCurrentPriceCents(currentPrice);
            item.setPriceChanged(originalPrice != null && currentPrice != null && !originalPrice.equals(currentPrice));
            item.setStockLeft(availability.stockLeft());
            item.setAvailable(availability.available());
            item.setAvailabilityStatus(availability.status());
            item.setReason(availability.reason());
            item.setOriginalQuantity(originalQuantity);
            item.setOrderedQuantity(originalQuantity);
            item.setSelectedQuantity(preview.select(originalQuantity));
            orderedItems.add(item);
        }

        OrderAgainVO response = new OrderAgainVO();
        response.setSourceOrderId(order.getId());
        response.setMerchantId(order.getMerchantId());
        response.setItems(orderedItems);
        return response;
    }

    private MenuDishClient.DishInfo getDish(Long dishId) {
        try {
            var response = menuDishClient.getDish(dishId);
            if (response == null) throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            if (response.getCode() == ResultCode.MENU_DISH_NOT_FOUND.getCode()) return null;
            if (response.getCode() != ResultCode.SUCCESS.getCode()) {
                throw new BusinessException(response.getCode(), response.getMessage());
            }
            return response.getData();
        } catch (FeignException.BadRequest missingDish) {
            return null;
        } catch (FeignException unavailable) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
    }

    private CurrentAvailability currentAvailability(MenuDishClient.DishInfo dish, Long expectedMerchantId) {
        if (dish == null) return new CurrentAvailability(0, false, null, null, "DISCONTINUED", "菜品已下架或已删除");
        if (dish.getPriceCents() == null || dish.getPriceCents() <= 0) {
            return new CurrentAvailability(0, false, null, null, "INVALID_PRICE", "当前菜品价格无效，暂不可购买");
        }
        if (expectedMerchantId != null && !Objects.equals(expectedMerchantId, dish.getMerchantId())) {
            return new CurrentAvailability(0, false, null, null, "NOT_ON_SALE", "菜品已不属于原窗口");
        }

        MenuInventoryClient.InventoryInfo inventory;
        try {
            var response = menuInventoryClient.getInventory(dish.getId());
            if (response == null) throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            if (response.getCode() == ResultCode.MENU_DISH_NOT_FOUND.getCode()) {
                return new CurrentAvailability(0, false, null, null, "OUT_OF_STOCK", "今日没有可售库存");
            }
            if (response.getCode() != ResultCode.SUCCESS.getCode()) {
                throw new BusinessException(response.getCode(), response.getMessage());
            }
            inventory = response.getData();
        } catch (FeignException.BadRequest missingInventory) {
            return new CurrentAvailability(0, false, null, null, "OUT_OF_STOCK", "今日没有可售库存");
        } catch (FeignException unavailable) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (inventory == null) return new CurrentAvailability(0, false, null, null, "OUT_OF_STOCK", "今日没有可售库存");

        int stockLeft = inventory.getStockLeft() == null ? 0 : Math.max(0, inventory.getStockLeft());
        var availabilityFrom = inventory.getAvailabilityFrom();
        var availabilityUntil = inventory.getAvailabilityUntil();
        if (!Integer.valueOf(1).equals(dish.getOnShelf())) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil,
                    "NOT_ON_SALE", "菜品已停售");
        }
        if (!Boolean.TRUE.equals(inventory.getOnTodayMenu())) {
            return new CurrentAvailability(0, false, availabilityFrom, availabilityUntil,
                    "NOT_IN_TODAY_MENU", "当前菜单中没有该菜品");
        }
        if (Boolean.TRUE.equals(inventory.getSoldOut()) || stockLeft == 0) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil, "SOLD_OUT", "今日已售罄");
        }
        if (!Boolean.TRUE.equals(inventory.getAvailable())) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil,
                    "OUT_OF_SUPPLY_WINDOW", "当前不在供应时段");
        }
        return new CurrentAvailability(stockLeft, true, availabilityFrom, availabilityUntil, "AVAILABLE", null);
    }

    private static void requireUser(Long userId) {
        if (userId == null || userId <= 0) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }

    private static void requireOrderId(Long orderId) {
        if (orderId == null || orderId <= 0) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
    }

    private static final class DishPreview {
        private final MenuDishClient.DishInfo dish;
        private final CurrentAvailability availability;
        private int remaining;

        private DishPreview(MenuDishClient.DishInfo dish, CurrentAvailability availability) {
            this.dish = dish;
            this.availability = availability;
            remaining = availability.available() ? Math.min(100, availability.stockLeft()) : 0;
        }

        private int select(int requested) {
            int selected = Math.min(Math.max(0, requested), remaining);
            remaining -= selected;
            return selected;
        }
    }

    private record CurrentAvailability(int stockLeft, boolean available,
                                       java.time.LocalTime availabilityFrom, java.time.LocalTime availabilityUntil,
                                       String status, String reason) {
    }
}
