package com.canteen.menu.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.StockDeductRequest;
import com.canteen.menu.dto.StockReplaceRequest;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.StockReservationMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.math.BigDecimal;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

@Slf4j
@Service
@RequiredArgsConstructor
public class StockService {

    private static final Duration CACHE_LIFETIME = Duration.ofDays(7);
    private static final DefaultRedisScript<Long> RESERVE = script("reserve-stock.lua");
    private static final DefaultRedisScript<Long> RESTORE = script("restore-stock.lua");
    private static final DefaultRedisScript<Long> REPLACE = script("replace-stock.lua");

    private final StringRedisTemplate redis;
    private final DishMapper dishMapper;
    private final DailyMenuItemMapper menuItems;
    private final StockReservationMapper reservations;
    private final Clock clock;

    @Transactional
    public boolean deduct(StockDeductRequest request) {
        var quantities = quantities(request);
        var date = LocalDate.parse(request.getBusinessDate());
        var existing = reservations.lock(request.getOrderId());
        if (existing != null) {
            verifyReservation(existing, date, quantities);
            return "RESERVED".equals(existing.state());
        }
        List<DailyMenuItem> rows = lockStocks(quantities, date);
        if (rows.size() != quantities.size()) {
            return false;
        }
        LocalTime now = LocalTime.now(clock);
        if (rows.stream().anyMatch(row -> !availableAt(row, now)
                || row.getStockLeft() == null || row.getStockLeft() <= 0)
                || !allDishesOnShelf(quantities.keySet())) {
            return false;
        }
        var keys = stockKeys(request, date, rows);
        var args = stockArguments(quantities, rows);
        Long result;
        try {
            result = redis.execute(RESERVE, keys, args.toArray(String[]::new));
        } catch (RuntimeException failure) {
            throw new IllegalStateException("Redis stock reservation failed", failure);
        }
        if (result == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (result == 0) {
            return false;
        }
        clearCacheAfterRollback(keys);
        for (var row : rows) {
            change(row, -quantities.get(row.getDishId()));
        }
        reservations.reserve(request.getOrderId(), date, quantities.toString());
        return true;
    }

    @Transactional
    public void restore(StockDeductRequest request) {
        var quantities = quantities(request);
        var date = LocalDate.parse(request.getBusinessDate());
        var reservation = reservations.lock(request.getOrderId());
        if (reservation == null) {
            return;
        }
        verifyReservation(reservation, date, quantities);
        if ("RESTORED".equals(reservation.state())) {
            return;
        }
        List<DailyMenuItem> rows = lockStocks(quantities, date);
        if (rows.size() != quantities.size()) {
            throw new IllegalStateException("Reserved menu item missing for order " + request.getOrderId());
        }
        var keys = stockKeys(request, date, rows);
        var args = stockArguments(quantities, rows);
        args.add("PERSISTED");
        Long result = redis.execute(RESTORE, keys, args.toArray(String[]::new));
        if (result == null || result == 0) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        clearCacheAfterRollback(keys);
        for (var row : rows) {
            change(row, quantities.get(row.getDishId()));
        }
        reservations.restore(request.getOrderId());
    }

    @Transactional
    public boolean replace(StockReplaceRequest request) {
        var date = LocalDate.parse(request.getBusinessDate());
        var current = replacementQuantities(request.getCurrentItems());
        var replacement = replacementQuantities(request.getReplacementItems());
        var reservation = reservations.lock(request.getOrderId());
        if (reservation == null || !date.equals(reservation.businessDate())
                || !"RESERVED".equals(reservation.state())) {
            return false;
        }
        if (replacement.toString().equals(reservation.quantities())) {
            return true;
        }
        verifyReservation(reservation, date, current);

        var allDishIds = new java.util.TreeSet<Long>();
        allDishIds.addAll(current.keySet());
        allDishIds.addAll(replacement.keySet());
        List<DailyMenuItem> rows = allDishIds.stream()
                .map(dishId -> menuItems.lockStock(dishId, date))
                .filter(Objects::nonNull)
                .toList();
        if (rows.size() != allDishIds.size()) {
            return false;
        }

        var keys = replacementStockKeys(request.getOrderId(), date, rows);
        var args = replacementStockArguments(current, replacement, rows);
        Long result = redis.execute(REPLACE, keys, args.toArray(String[]::new));
        if (result == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (result == 0) {
            return false;
        }
        clearCacheAfterRollback(keys);
        for (var row : rows) {
            int delta = current.getOrDefault(row.getDishId(), 0)
                    - replacement.getOrDefault(row.getDishId(), 0);
            if (delta != 0) {
                change(row, delta);
            }
        }
        if (reservations.replaceQuantities(request.getOrderId(), replacement.toString()) != 1) {
            throw new IllegalStateException("Could not update stock reservation for order " + request.getOrderId());
        }
        return true;
    }

    public record StockView(long dishId, int stockLeft, int threshold, boolean replenishmentSuggested) {}

    public record StockChange(int stockBefore, int stockAfter, StockView view) {}

    public record MerchantStockAnalysis(long merchantId, long stockLeft, long estimatedSold,
                                        long replenishmentSuggested, BigDecimal knownCaloriesKcal,
                                        BigDecimal knownProteinGrams, long unitsWithoutFullNutrition,
                                        List<DishAnalysis> dishes) {}
    public record DishAnalysis(long dishId, int stockLeft, long estimatedSold, int threshold,
                               long replenishUnits, BigDecimal caloriesKcal, BigDecimal proteinGrams) {}
    public record DailyStockReconciliation(LocalDate businessDate, long menuItems, long databaseStock,
                                          long initialStock, long stockAdjustments,
                                          boolean balanced, Map<Long, Long> unitsUsedByDish) {}

    @Scheduled(cron = "${STOCK_RECONCILIATION_CRON:0 30 0 * * *}")
    public void reconcilePreviousDay() {
        var report = reconcileStock(LocalDate.now(clock).minusDays(1));
        if (!report.balanced()) {
            log.error("Daily stock reconciliation mismatch date={} byDish={}",
                    report.businessDate(), report.unitsUsedByDish());
        }
    }

    public DailyStockReconciliation reconcileStock(LocalDate date) {
        var rows = menuItems.findDailyStocks(date);
        long current = 0;
        long initial = 0;
        long adjustments = 0;
        var used = new TreeMap<Long, Long>();
        for (var row : rows) {
            int adjustment = row.getStockAdjustment() == null ? 0 : row.getStockAdjustment();
            int stockInit = row.getStockInit() == null ? 0 : row.getStockInit();
            int stockLeft = row.getStockLeft() == null ? 0 : row.getStockLeft();
            used.merge(row.getDishId(), (long) stockInit + adjustment - stockLeft, Long::sum);
            current += stockLeft;
            initial += stockInit;
            adjustments += adjustment;
        }
        return new DailyStockReconciliation(date, rows.size(), current, initial, adjustments,
                used.values().stream().allMatch(units -> units >= 0), Map.copyOf(used));
    }

    public MerchantStockAnalysis analyzeMerchant(long merchantId, LocalDate date) {
        long left = 0;
        long sold = 0;
        long restock = 0;
        BigDecimal calories = BigDecimal.ZERO;
        BigDecimal protein = BigDecimal.ZERO;
        long unitsWithoutFullNutrition = 0;
        List<DishAnalysis> details = new ArrayList<>();
        for (var row : menuItems.findMerchantStocks(merchantId, date)) {
            left += row.getStockLeft();
            long soldUnits = Math.max(0, (long) row.getStockInit() + row.getStockAdjustment() - row.getStockLeft());
            sold += soldUnits;
            var dish = dishMapper.selectById(row.getDishId());
            int threshold = dish == null || dish.getThreshold() == null ? 5 : dish.getThreshold();
            long replenishUnits = row.getStockLeft() <= threshold
                    ? Math.max(0, (long) row.getStockInit() - row.getStockLeft()) : 0;
            restock += replenishUnits;
            BigDecimal dishCalories = dish == null ? null : dish.getCaloriesKcal();
            BigDecimal dishProtein = dish == null ? null : dish.getProteinGrams();
            if (dishCalories != null) calories = calories.add(dishCalories.multiply(BigDecimal.valueOf(soldUnits)));
            if (dishProtein != null) protein = protein.add(dishProtein.multiply(BigDecimal.valueOf(soldUnits)));
            if (dishCalories == null || dishProtein == null) {
                unitsWithoutFullNutrition += soldUnits;
            }
            details.add(new DishAnalysis(row.getDishId(), row.getStockLeft(), soldUnits, threshold,
                    replenishUnits, dishCalories, dishProtein));
        }
        return new MerchantStockAnalysis(merchantId, left, sold, restock, calories, protein,
                unitsWithoutFullNutrition, List.copyOf(details));
    }

    public StockView getStockView(long dishId) {
        var dish = dishMapper.selectById(dishId);
        if (dish == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        var row = menuItems.findStock(dishId, LocalDate.now(clock));
        int available = row == null ? 0 : row.getStockLeft();
        int threshold = dish.getThreshold() == null ? 5 : dish.getThreshold();
        return new StockView(dishId, available, threshold, available <= threshold);
    }

    @Transactional
    public StockView estimateStock(long dishId, int stockLeft) {
        return setStock(dishId, stockLeft).view();
    }

    @Transactional
    public StockChange setStock(long dishId, int stockLeft) {
        if (stockLeft < 0 || stockLeft > 100000) {
            throw new IllegalArgumentException("stockLeft must be between 0 and 100000");
        }
        var date = LocalDate.now(clock);
        var row = menuItems.lockStock(dishId, date);
        if (row == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND, "菜品未列入今日菜单");
        }
        int before = row.getStockLeft() == null ? 0 : row.getStockLeft();
        int priorAdjustment = row.getStockAdjustment() == null ? 0 : row.getStockAdjustment();
        if (menuItems.recordEstimate(row.getId(), stockLeft, priorAdjustment + stockLeft - before) != 1) {
            throw new IllegalStateException("Could not set stock for dish " + dishId);
        }
        if (stockLeft > 0 && Boolean.TRUE.equals(row.getSoldOut())) {
            menuItems.updateSoldOut(row.getId(), false);
        }
        updateStockCache(date, dishId, stockLeft);
        return new StockChange(before, stockLeft, getStockView(dishId));
    }

    @Transactional
    public StockChange restock(long dishId, int quantity) {
        if (quantity < 1 || quantity > 100000) {
            throw new IllegalArgumentException("quantity must be between 1 and 100000");
        }
        var date = LocalDate.now(clock);
        var row = menuItems.lockStock(dishId, date);
        if (row == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND, "菜品未列入今日菜单");
        }
        int before = row.getStockLeft() == null ? 0 : row.getStockLeft();
        int after = Math.addExact(before, quantity);
        if (after > 100000) {
            throw new IllegalArgumentException("stockLeft must not exceed 100000");
        }
        int priorAdjustment = row.getStockAdjustment() == null ? 0 : row.getStockAdjustment();
        if (menuItems.recordEstimate(row.getId(), after, priorAdjustment + quantity) != 1) {
            throw new IllegalStateException("Could not restock dish " + dishId);
        }
        if (Boolean.TRUE.equals(row.getSoldOut())) {
            menuItems.updateSoldOut(row.getId(), false);
        }
        updateStockCache(date, dishId, after);
        return new StockChange(before, after, getStockView(dishId));
    }

    private void updateStockCache(LocalDate date, long dishId, int stockLeft) {
        String key = cacheKey(date, dishId);
        var priorCache = redis.opsForValue().get(key);
        redis.opsForValue().set(key, String.valueOf(stockLeft), CACHE_LIFETIME);
        restoreCacheAfterRollback(key, priorCache);
    }

    private static boolean availableAt(DailyMenuItem row, LocalTime now) {
        if (Boolean.TRUE.equals(row.getSoldOut())) {
            return false;
        }
        return (row.getAvailabilityFrom() == null || !now.isBefore(row.getAvailabilityFrom()))
                && (row.getAvailabilityUntil() == null || now.isBefore(row.getAvailabilityUntil()));
    }

    private static void verifyReservation(StockReservationMapper.Reservation reservation,
                                          LocalDate date, TreeMap<Long, Integer> quantities) {
        if (!date.equals(reservation.businessDate()) || !quantities.toString().equals(reservation.quantities())) {
            throw new BusinessException(ResultCode.ORDER_IDEMPOTENT_DUPLICATE, "订单库存明细不一致");
        }
    }

    private List<DailyMenuItem> lockStocks(TreeMap<Long, Integer> quantities, LocalDate date) {
        return quantities.keySet().stream()
                .map(dishId -> menuItems.lockStock(dishId, date))
                .filter(Objects::nonNull)
                .toList();
    }

    private boolean allDishesOnShelf(java.util.Collection<Long> dishIds) {
        var onShelfIds = dishMapper.selectBatchIds(dishIds).stream()
                .filter(dish -> Integer.valueOf(1).equals(dish.getOnShelf()))
                .map(dish -> dish.getId())
                .collect(java.util.stream.Collectors.toSet());
        return onShelfIds.containsAll(dishIds);
    }

    private void change(DailyMenuItem row, int delta) {
        if (menuItems.adjustStock(row.getId(), delta) != 1) {
            throw new IllegalStateException("Could not update stock for dish " + row.getDishId());
        }
    }

    private static TreeMap<Long, Integer> quantities(StockDeductRequest request) {
        var items = request.getItems();
        var quantities = new TreeMap<Long, Integer>();
        if (items == null || items.isEmpty()) {
            throw new IllegalArgumentException("库存明细不能为空");
        }
        for (var item : items) {
            if (item.getDishId() == null || item.getDishId() <= 0 || item.getQuantity() == null
                    || item.getQuantity() <= 0) {
                throw new IllegalArgumentException("库存明细必须包含有效菜品与正数数量");
            }
            quantities.merge(item.getDishId(), item.getQuantity(), Math::addExact);
        }
        return quantities;
    }

    private static TreeMap<Long, Integer> replacementQuantities(List<StockReplaceRequest.StockItem> items) {
        var quantities = new TreeMap<Long, Integer>();
        if (items == null || items.isEmpty()) {
            throw new IllegalArgumentException("库存明细不能为空");
        }
        for (var item : items) {
            if (item.getDishId() == null || item.getDishId() <= 0 || item.getQuantity() == null
                    || item.getQuantity() <= 0) {
                throw new IllegalArgumentException("库存明细必须包含有效菜品与正数数量");
            }
            quantities.merge(item.getDishId(), item.getQuantity(), Math::addExact);
        }
        return quantities;
    }

    private static List<String> replacementStockKeys(long orderId, LocalDate date, List<DailyMenuItem> rows) {
        var keys = new ArrayList<String>();
        keys.add("stock:{" + date + "}:order:" + orderId);
        for (var row : rows) {
            keys.add(cacheKey(date, row.getDishId()));
        }
        return keys;
    }

    private static List<String> replacementStockArguments(TreeMap<Long, Integer> current,
                                                            TreeMap<Long, Integer> replacement,
                                                            List<DailyMenuItem> rows) {
        var args = new ArrayList<String>();
        for (var row : rows) {
            args.add(String.valueOf(current.getOrDefault(row.getDishId(), 0)));
            args.add(String.valueOf(replacement.getOrDefault(row.getDishId(), 0)));
            args.add(String.valueOf(row.getStockLeft()));
        }
        return args;
    }

    private static List<String> stockKeys(StockDeductRequest request, LocalDate date, List<DailyMenuItem> rows) {
        var keys = new ArrayList<String>();
        keys.add("stock:{" + date + "}:order:" + request.getOrderId());
        for (var row : rows) {
            keys.add(cacheKey(date, row.getDishId()));
        }
        return keys;
    }

    private static List<String> stockArguments(TreeMap<Long, Integer> quantities, List<DailyMenuItem> rows) {
        var args = new ArrayList<String>();
        for (var row : rows) {
            args.add(String.valueOf(quantities.get(row.getDishId())));
            args.add(String.valueOf(row.getStockLeft()));
        }
        return args;
    }

    private void restoreCacheAfterRollback(String key, String priorValue) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    try {
                        if (priorValue == null) {
                            redis.delete(key);
                        } else {
                            redis.opsForValue().set(key, priorValue, CACHE_LIFETIME);
                        }
                    } catch (RuntimeException e) {
                        log.error("Unable to restore stock cache after transaction rollback", e);
                    }
                }
            }
        });
    }

    private void clearCacheAfterRollback(List<String> keys) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    try {
                        redis.delete(keys);
                    } catch (RuntimeException e) {
                        log.error("Unable to clear stock cache after transaction rollback", e);
                    }
                }
            }
        });
    }

    private static String cacheKey(LocalDate date, long dishId) {
        return "stock:{" + date + "}:dish:" + dishId;
    }

    private static DefaultRedisScript<Long> script(String name) {
        var script = new DefaultRedisScript<Long>();
        script.setLocation(new ClassPathResource("lua/" + name));
        script.setResultType(Long.class);
        return script;
    }
}
