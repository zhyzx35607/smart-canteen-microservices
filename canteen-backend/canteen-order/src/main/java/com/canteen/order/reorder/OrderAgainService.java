package com.canteen.order.reorder;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuDailyClient;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import feign.FeignException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Service
@RequiredArgsConstructor
public class OrderAgainService {

    private final OrderMapper orderMapper;
    private final OrderItemMapper orderItemMapper;
    private final MenuDishClient menuDishClient;
    private final MenuDailyClient menuDailyClient;

    public OrderAgainVO previewOrderAgain(Long userId, Long orderId, LocalDate date, String pickupWindow) {
        requireUser(userId);
        Order order = orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                .eq(Order::getId, orderId)
                .eq(Order::getUserId, userId));
        if (order == null) throw new BusinessException(ResultCode.ORDER_NOT_FOUND);

        PickupRange range = parsePickupWindow(pickupWindow);
        var availabilityResponse = menuDailyClient.getAvailability(
                order.getMerchantId(), date, range.from(), range.until());
        if (availabilityResponse == null) throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        if (availabilityResponse.getCode() != ResultCode.SUCCESS.getCode()) {
            throw new BusinessException(availabilityResponse.getCode(), availabilityResponse.getMessage());
        }
        var availabilityData = availabilityResponse.getData();
        Map<Long, MenuDailyClient.DailyAvailabilityItem> availabilityByDish = new HashMap<>();
        if (availabilityData != null && availabilityData.getItems() != null) {
            for (var item : availabilityData.getItems()) {
                if (item.getDishId() != null) availabilityByDish.putIfAbsent(item.getDishId(), item);
            }
        }

        List<OrderItem> orderItems = orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>()
                .eq(OrderItem::getOrderId, orderId)
                .orderByAsc(OrderItem::getId));
        var orderedItems = new ArrayList<OrderAgainVO.Item>(orderItems.size());
        var previews = new HashMap<Long, DishPreview>();
        long previewTotal = 0;
        for (OrderItem orderItem : orderItems) {
            Long dishId = orderItem.getDishId();
            var preview = previews.computeIfAbsent(dishId, id -> {
                var currentDish = getDish(id);
                var dailyItem = availabilityByDish.get(id);
                return new DishPreview(currentDish, dailyItem, currentAvailability(dailyItem));
            });
            var dish = preview.dish;
            var dailyItem = preview.dailyItem;
            String name = dish != null && dish.getName() != null && !dish.getName().isBlank()
                    ? dish.getName() : dailyItem != null && dailyItem.getName() != null && !dailyItem.getName().isBlank()
                    ? dailyItem.getName() : orderItem.getDishNameSnapshot() == null
                    ? "已下架菜品" : orderItem.getDishNameSnapshot();
            var availability = preview.availability;
            Integer currentPrice = dailyItem != null && dailyItem.getPriceCents() != null
                    ? dailyItem.getPriceCents() : dish == null ? null : dish.getPriceCents();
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
            int selectedQuantity = preview.select(originalQuantity);
            item.setSelectedQuantity(selectedQuantity);
            long previewAmount = currentPrice == null
                    ? 0 : Math.multiplyExact((long) currentPrice, selectedQuantity);
            item.setPreviewAmountCents(previewAmount);
            previewTotal = Math.addExact(previewTotal, previewAmount);
            orderedItems.add(item);
        }

        OrderAgainVO response = new OrderAgainVO();
        response.setSourceOrderId(order.getId());
        response.setMerchantId(order.getMerchantId());
        response.setOriginalTotalCents(order.getTotalCents());
        response.setDate(date);
        response.setPickupWindow(pickupWindow);
        response.setPreviewTotalCents(previewTotal);
        response.setItems(orderedItems);
        return response;
    }

    private static PickupRange parsePickupWindow(String pickupWindow) {
        if (pickupWindow == null || !pickupWindow.matches("\\d{2}:\\d{2}-\\d{2}:\\d{2}")) {
            throw new BusinessException(-1, "取餐时段格式应为 HH:mm-HH:mm");
        }
        try {
            String[] parts = pickupWindow.split("-");
            LocalTime from = LocalTime.parse(parts[0], DateTimeFormatter.ofPattern("HH:mm"));
            LocalTime until = LocalTime.parse(parts[1], DateTimeFormatter.ofPattern("HH:mm"));
            if (!from.isBefore(until)) throw new BusinessException(-1, "取餐开始时间必须早于结束时间");
            return new PickupRange(from, until);
        } catch (DateTimeParseException ex) {
            throw new BusinessException(-1, "请输入有效的取餐时段，格式为 HH:mm-HH:mm");
        }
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
        }
    }

    private CurrentAvailability currentAvailability(MenuDailyClient.DailyAvailabilityItem item) {
        if (item == null) {
            return new CurrentAvailability(0, false, "NOT_IN_TARGET_MENU", "所选日期及取餐时段没有该菜品");
        }
        int stockLeft = item.getStockLeft() == null ? 0 : Math.max(0, item.getStockLeft());
        String status = item.getStatus();
        if ("SOLD_OUT".equals(status) || stockLeft == 0) {
            return new CurrentAvailability(stockLeft, false, "SOLD_OUT", "所选日期/时段已售罄");
        }
        if ("UNAVAILABLE".equals(status)) {
            return new CurrentAvailability(stockLeft, false, "NOT_ON_SALE", "菜品已停售");
        }
        if (!Boolean.TRUE.equals(item.getAvailable())) {
            return new CurrentAvailability(stockLeft, false, "OUT_OF_SUPPLY_WINDOW", "所选日期/时段不可供应");
        }
        return new CurrentAvailability(stockLeft, true,
                "LOW_STOCK".equals(status) ? "LOW_STOCK" : "AVAILABLE", null);
    }

    private static void requireUser(Long userId) {
        if (userId == null || userId <= 0) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }

    private static final class DishPreview {
        private final MenuDishClient.DishInfo dish;
        private final MenuDailyClient.DailyAvailabilityItem dailyItem;
        private final CurrentAvailability availability;
        private int remaining;

        private DishPreview(MenuDishClient.DishInfo dish, MenuDailyClient.DailyAvailabilityItem dailyItem,
                            CurrentAvailability availability) {
            this.dish = dish;
            this.dailyItem = dailyItem;
            this.availability = availability;
            remaining = availability.available() ? Math.min(100, availability.stockLeft()) : 0;
        }

        private int select(int requested) {
            int selected = Math.min(Math.max(0, requested), remaining);
            remaining -= selected;
            return selected;
        }
    }

    private record PickupRange(LocalTime from, LocalTime until) {
    }

    private record CurrentAvailability(int stockLeft, boolean available, String status, String reason) {
    }
}
