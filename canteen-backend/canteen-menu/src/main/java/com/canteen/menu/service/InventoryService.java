package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.entity.InventoryAdjustment;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.InventoryAdjustmentMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

@Service
@RequiredArgsConstructor
public class InventoryService {

    private final StockService stockService;
    private final DailyMenuItemMapper menuItems;
    private final DishMapper dishes;
    private final InventoryAdjustmentMapper adjustments;
    private final Clock clock;

    public record InventoryView(long dishId, long merchantId, String dishName, int priceCents,
                                int stockLeft, int currentStock, int threshold,
                                boolean replenishmentSuggested, boolean soldOut, boolean available, boolean onTodayMenu,
                                LocalTime availabilityFrom, LocalTime availabilityUntil) {}

    public record AdjustmentView(long id, Long operatorId, String operator, String action, String reason,
                                 int stockBefore, int stockAfter, int stockLeft,
                                 LocalTime availabilityFrom, LocalTime availabilityUntil,
                                 LocalDateTime createdAt, LocalDateTime timestamp) {}

    public record HistoryView(int currentStock, List<AdjustmentView> records) {}

    public List<InventoryView> list(Long merchantId, boolean lowStock) {
        LocalDate today = LocalDate.now(clock);
        List<DailyMenuItem> rows = merchantId == null
                ? menuItems.findDailyStocks(today)
                : menuItems.findMerchantStocks(merchantId, today);
        return rows.stream().map(row -> view(row, dishes.selectById(row.getDishId())))
                .filter(view -> view.dishId() > 0)
                .filter(view -> !lowStock || view.replenishmentSuggested())
                .toList();
    }

    public InventoryView get(long dishId) {
        Dish dish = requireDish(dishId);
        DailyMenuItem row = menuItems.findStock(dishId, LocalDate.now(clock));
        return row == null ? emptyView(dish) : view(row, dish);
    }

    public HistoryView history(long dishId) {
        InventoryView current = get(dishId);
        var rows = adjustments.selectList(new LambdaQueryWrapper<InventoryAdjustment>()
                .eq(InventoryAdjustment::getDishId, dishId)
                .orderByDesc(InventoryAdjustment::getCreatedAt)
                .orderByDesc(InventoryAdjustment::getId)
                .last("LIMIT 100"));
        var records = rows.stream().map(row -> new AdjustmentView(
                row.getId(), row.getOperatorId(), row.getOperatorId() == null ? "System" : "User " + row.getOperatorId(),
                row.getAction(), row.getReason(), value(row.getStockBefore()), value(row.getStockAfter()),
                value(row.getStockAfter()), row.getAvailabilityFromAfter(), row.getAvailabilityUntilAfter(),
                row.getCreatedAt(), row.getCreatedAt())).toList();
        return new HistoryView(current.stockLeft(), records);
    }

    public boolean belongsToMerchant(long dishId, Long merchantId) {
        Dish dish = dishes.selectById(dishId);
        return merchantId != null && dish != null && merchantId.equals(dish.getMerchantId());
    }

    @Transactional
    public InventoryView setQuantity(long dishId, int stockLeft, Long operatorId, String reason) {
        DailyMenuItem before = lockItem(dishId);
        Dish dish = requireDish(dishId);
        stockService.setStock(dishId, stockLeft);
        DailyMenuItem after = menuItems.findStock(dishId, LocalDate.now(clock));
        record(before, after, dish, operatorId, "STOCK_SET", reason);
        return view(after, dish);
    }

    @Transactional
    public InventoryView restock(long dishId, int quantity, Long operatorId, String reason) {
        DailyMenuItem before = lockItem(dishId);
        Dish dish = requireDish(dishId);
        stockService.restock(dishId, quantity);
        DailyMenuItem after = menuItems.findStock(dishId, LocalDate.now(clock));
        record(before, after, dish, operatorId, "RESTOCK", reason);
        return view(after, dish);
    }

    @Transactional
    public InventoryView setSoldOut(long dishId, boolean soldOut, Long operatorId, String reason) {
        DailyMenuItem before = lockItem(dishId);
        Dish dish = requireDish(dishId);
        if (soldOut) {
            stockService.setStock(dishId, 0);
        }
        if (menuItems.updateSoldOut(before.getId(), soldOut) != 1) {
            throw new IllegalStateException("Could not update sold-out status for dish " + dishId);
        }
        DailyMenuItem after = menuItems.findStock(dishId, LocalDate.now(clock));
        record(before, after, dish, operatorId, "SOLD_OUT", reason);
        return view(after, dish);
    }

    @Transactional
    public InventoryView setAvailability(long dishId, LocalTime from, LocalTime until,
                                         Long operatorId, String reason) {
        if (from == null || until == null || !from.isBefore(until)) {
            throw new IllegalArgumentException("availabilityFrom must be before availabilityUntil");
        }
        DailyMenuItem before = lockItem(dishId);
        Dish dish = requireDish(dishId);
        if (menuItems.updateAvailability(before.getId(), from, until) != 1) {
            throw new IllegalStateException("Could not update availability for dish " + dishId);
        }
        DailyMenuItem after = menuItems.findStock(dishId, LocalDate.now(clock));
        record(before, after, dish, operatorId, "AVAILABILITY_WINDOW", reason);
        return view(after, dish);
    }

    private DailyMenuItem lockItem(long dishId) {
        DailyMenuItem row = menuItems.lockStock(dishId, LocalDate.now(clock));
        if (row == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND, "菜品未列入今日菜单");
        }
        return row;
    }

    private Dish requireDish(long dishId) {
        Dish dish = dishes.selectById(dishId);
        if (dish == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        return dish;
    }

    private void record(DailyMenuItem before, DailyMenuItem after, Dish dish, Long operatorId,
                        String action, String reason) {
        InventoryAdjustment event = new InventoryAdjustment();
        event.setMenuItemId(after.getId());
        event.setDishId(after.getDishId());
        event.setMerchantId(dish.getMerchantId());
        event.setOperatorId(operatorId);
        event.setAction(action);
        event.setReason(reason.trim());
        event.setStockBefore(value(before.getStockLeft()));
        event.setStockAfter(value(after.getStockLeft()));
        event.setSoldOutBefore(Boolean.TRUE.equals(before.getSoldOut()));
        event.setSoldOutAfter(Boolean.TRUE.equals(after.getSoldOut()));
        event.setAvailabilityFromBefore(before.getAvailabilityFrom());
        event.setAvailabilityUntilBefore(before.getAvailabilityUntil());
        event.setAvailabilityFromAfter(after.getAvailabilityFrom());
        event.setAvailabilityUntilAfter(after.getAvailabilityUntil());
        event.setCreatedAt(LocalDateTime.now(clock));
        adjustments.insert(event);
    }

    private InventoryView view(DailyMenuItem row, Dish dish) {
        if (dish == null) {
            return new InventoryView(row.getDishId(), 0, "", 0, value(row.getStockLeft()), value(row.getStockLeft()),
                    0, false, Boolean.TRUE.equals(row.getSoldOut()), false, true,
                    row.getAvailabilityFrom(), row.getAvailabilityUntil());
        }
        int stockLeft = value(row.getStockLeft());
        int threshold = dish.getThreshold() == null ? 5 : dish.getThreshold();
        LocalTime now = LocalTime.now(clock);
        boolean inWindow = (row.getAvailabilityFrom() == null || !now.isBefore(row.getAvailabilityFrom()))
                && (row.getAvailabilityUntil() == null || now.isBefore(row.getAvailabilityUntil()));
        boolean soldOut = Boolean.TRUE.equals(row.getSoldOut());
        boolean available = Integer.valueOf(1).equals(dish.getOnShelf()) && stockLeft > 0 && !soldOut && inWindow;
        return new InventoryView(row.getDishId(), dish.getMerchantId(), dish.getName(),
                dish.getPriceCents() == null ? 0 : dish.getPriceCents(), stockLeft, stockLeft,
                threshold, stockLeft <= threshold, soldOut, available, true,
                row.getAvailabilityFrom(), row.getAvailabilityUntil());
    }

    private static InventoryView emptyView(Dish dish) {
        int threshold = dish.getThreshold() == null ? 5 : dish.getThreshold();
        return new InventoryView(dish.getId(), dish.getMerchantId(), dish.getName(),
                dish.getPriceCents() == null ? 0 : dish.getPriceCents(), 0, 0, threshold,
                true, false, false, false, null, null);
    }

    private static int value(Integer value) {
        return value == null ? 0 : value;
    }
}
