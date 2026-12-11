package com.canteen.user.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.user.dto.SavedMealRequest;
import com.canteen.user.dto.SavedMealVO;
import com.canteen.user.entity.SavedMeal;
import com.canteen.user.entity.SavedMealItem;
import com.canteen.user.feign.MenuDailyMenuClient;
import com.canteen.user.feign.MenuDishClient;
import com.canteen.user.feign.MenuMerchantClient;
import com.canteen.user.mapper.SavedMealItemMapper;
import com.canteen.user.mapper.SavedMealMapper;
import feign.FeignException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class SavedMealService {

    private static final int MAX_ITEM_QUANTITY = 100;

    private final SavedMealMapper savedMealMapper;
    private final SavedMealItemMapper savedMealItemMapper;
    private final MenuDailyMenuClient menuDailyMenuClient;
    private final MenuDishClient menuDishClient;
    private final MenuMerchantClient menuMerchantClient;

    public List<SavedMealVO> list(Long userId) {
        requireUser(userId);
        return savedMealMapper.selectList(new LambdaQueryWrapper<SavedMeal>()
                        .eq(SavedMeal::getUserId, userId)
                        .orderByDesc(SavedMeal::getCreatedAt)
                        .orderByDesc(SavedMeal::getId))
                .stream()
                .map(this::mealView)
                .toList();
    }

    @Transactional
    public SavedMealVO save(Long userId, SavedMealRequest request) {
        requireUser(userId);
        SavedMeal savedMeal = new SavedMeal();
        savedMeal.setUserId(userId);
        savedMeal.setMerchantId(request.getMerchantId());
        savedMeal.setName(request.getName().trim());
        savedMealMapper.insert(savedMeal);

        replaceItems(savedMeal.getId(), savedMeal.getMerchantId(), request);
        return mealView(savedMeal);
    }

    @Transactional
    public SavedMealVO update(Long userId, Long id, SavedMealRequest request) {
        requireUser(userId);
        SavedMeal savedMeal = findOwnedMeal(userId, id);
        if (!Objects.equals(savedMeal.getMerchantId(), request.getMerchantId())) {
            throw new BusinessException(ResultCode.USER_SAVED_MEAL_INVALID, "套餐所属窗口不可修改");
        }
        List<SavedMealItem> items = createItems(savedMeal.getId(), savedMeal.getMerchantId(), request);

        savedMeal.setName(request.getName().trim());
        savedMealMapper.updateById(savedMeal);
        savedMealItemMapper.delete(new LambdaQueryWrapper<SavedMealItem>()
                .eq(SavedMealItem::getSavedMealId, savedMeal.getId()));
        items.forEach(savedMealItemMapper::insert);
        return mealView(savedMeal);
    }

    public SavedMealVO get(Long userId, Long id) {
        requireUser(userId);
        return mealView(findOwnedMeal(userId, id));
    }

    private SavedMeal findOwnedMeal(Long userId, Long id) {
        SavedMeal savedMeal = savedMealMapper.selectOne(new LambdaQueryWrapper<SavedMeal>()
                .eq(SavedMeal::getId, id)
                .eq(SavedMeal::getUserId, userId));
        if (savedMeal == null) {
            throw new BusinessException(ResultCode.USER_SAVED_MEAL_NOT_FOUND);
        }
        return savedMeal;
    }

    private void replaceItems(Long savedMealId, Long merchantId, SavedMealRequest request) {
        createItems(savedMealId, merchantId, request).forEach(savedMealItemMapper::insert);
    }

    private List<SavedMealItem> createItems(Long savedMealId, Long merchantId, SavedMealRequest request) {
        Map<Long, Integer> quantities = new LinkedHashMap<>();
        for (SavedMealRequest.Item item : request.getItems()) {
            int quantity = quantities.merge(item.getDishId(), item.getQuantity(), Integer::sum);
            if (quantity > MAX_ITEM_QUANTITY) {
                throw new BusinessException(ResultCode.USER_SAVED_MEAL_INVALID,
                        "套餐中同一菜品的总数量不能超过 " + MAX_ITEM_QUANTITY + " 份");
            }
        }

        List<SavedMealItem> items = new ArrayList<>(quantities.size());
        for (Map.Entry<Long, Integer> entry : quantities.entrySet()) {
            MenuDishClient.DishInfo dish = getDish(entry.getKey());
            if (dish == null || !Objects.equals(dish.getMerchantId(), merchantId)) {
                throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
            }

            SavedMealItem item = new SavedMealItem();
            item.setSavedMealId(savedMealId);
            item.setDishId(dish.getId());
            item.setDishNameSnapshot(dish.getName());
            item.setQuantity(entry.getValue());
            item.setSavedPriceCents(dish.getPriceCents());
            items.add(item);
        }
        return items;
    }

    private SavedMealVO mealView(SavedMeal savedMeal) {
        List<SavedMealItem> savedItems = savedMealItemMapper.selectList(new LambdaQueryWrapper<SavedMealItem>()
                .eq(SavedMealItem::getSavedMealId, savedMeal.getId())
                .orderByAsc(SavedMealItem::getId));
        MenuDailyMenuClient.DailyMenuInfo dailyMenu = getDailyMenu(savedMeal.getMerchantId());
        Map<Long, MenuDailyMenuClient.MenuItemInfo> currentItems = dailyMenu == null || dailyMenu.getItems() == null
                ? Map.of()
                : dailyMenu.getItems().stream().collect(Collectors.toMap(
                        MenuDailyMenuClient.MenuItemInfo::getDishId,
                        Function.identity(),
                        (first, ignored) -> first));
        boolean hasAvailableDishes = currentItems.values().stream()
                .anyMatch(item -> Boolean.TRUE.equals(item.getAvailable()));
        boolean windowAcceptingOrders = !hasAvailableDishes || isWindowAcceptingOrders(savedMeal.getMerchantId());
        String merchantName = dailyMenu != null && dailyMenu.getMerchantName() != null
                ? dailyMenu.getMerchantName() : getMerchantName(savedMeal.getMerchantId());

        SavedMealVO response = new SavedMealVO();
        response.setId(savedMeal.getId());
        response.setName(savedMeal.getName());
        response.setMerchantId(savedMeal.getMerchantId());
        response.setMerchantName(merchantName);
        response.setItems(new ArrayList<>(savedItems.size()));
        for (SavedMealItem savedItem : savedItems) {
            response.getItems().add(itemView(savedMeal, savedItem, currentItems.get(savedItem.getDishId()),
                    windowAcceptingOrders));
        }
        return response;
    }

    private SavedMealVO.Item itemView(SavedMeal savedMeal, SavedMealItem savedItem,
                                     MenuDailyMenuClient.MenuItemInfo menuItem, boolean windowAcceptingOrders) {
        MenuDishClient.DishInfo dish = getDish(savedItem.getDishId());
        SavedMealVO.Item response = new SavedMealVO.Item();
        response.setDishId(savedItem.getDishId());
        response.setDishName(savedItem.getDishNameSnapshot());
        response.setQuantity(savedItem.getQuantity());
        response.setSavedPriceCents(savedItem.getSavedPriceCents());

        Integer currentPrice = dish == null ? null : dish.getPriceCents();
        response.setCurrentPriceCents(currentPrice);
        response.setPriceChanged(savedItem.getSavedPriceCents() != null && currentPrice != null
                && !Objects.equals(savedItem.getSavedPriceCents(), currentPrice));

        if (dish == null) {
            setUnavailable(response, 0, "DISCONTINUED", "菜品已下架或已删除");
            return response;
        }
        if (!Objects.equals(dish.getMerchantId(), savedMeal.getMerchantId())) {
            setUnavailable(response, menuItem == null ? 0 : safeStock(menuItem.getStockLeft()),
                    "NOT_ON_SALE", "菜品已不属于原窗口");
            copyAvailabilityTimes(response, menuItem);
            return response;
        }
        if (!Integer.valueOf(1).equals(dish.getOnShelf())) {
            setUnavailable(response, menuItem == null ? 0 : safeStock(menuItem.getStockLeft()),
                    "NOT_ON_SALE", "菜品已停售");
            copyAvailabilityTimes(response, menuItem);
            return response;
        }
        if (menuItem == null) {
            setUnavailable(response, 0, "NOT_ON_MENU", "菜品未列入今日菜单");
            return response;
        }

        int stockLeft = safeStock(menuItem.getStockLeft());
        response.setStockLeft(stockLeft);
        response.setAvailabilityFrom(menuItem.getAvailabilityFrom());
        response.setAvailabilityUntil(menuItem.getAvailabilityUntil());
        if (Boolean.TRUE.equals(menuItem.getSoldOut()) || stockLeft == 0) {
            setUnavailable(response, stockLeft, "SOLD_OUT", "今日已售罄");
        } else if (stockLeft < savedItem.getQuantity()) {
            setUnavailable(response, stockLeft, "INSUFFICIENT_STOCK",
                    "库存不足，现余 " + stockLeft + " 份，套餐需要 " + savedItem.getQuantity() + " 份");
        } else if (!Boolean.TRUE.equals(menuItem.getAvailable())) {
            setUnavailable(response, stockLeft, "OUT_OF_SUPPLY_WINDOW", "当前不在供应时段");
        } else if (!windowAcceptingOrders) {
            setUnavailable(response, stockLeft, "WINDOW_CLOSED", "窗口当前未营业或暂停接单");
        } else {
            response.setStatus("AVAILABLE");
            response.setAvailable(true);
        }
        return response;
    }

    private MenuDailyMenuClient.DailyMenuInfo getDailyMenu(Long merchantId) {
        var response = menuDailyMenuClient.getTodayMenu(merchantId);
        if (response == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (response.getCode() == ResultCode.MENU_MERCHANT_NOT_FOUND.getCode()) {
            return null;
        }
        if (response.getCode() != ResultCode.SUCCESS.getCode()) {
            throw new BusinessException(response.getCode(), response.getMessage());
        }
        return response.getData();
    }

    private MenuDishClient.DishInfo getDish(Long dishId) {
        try {
            var response = menuDishClient.getDish(dishId);
            if (response == null) {
                throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            }
            if (response.getCode() == ResultCode.MENU_DISH_NOT_FOUND.getCode()) {
                return null;
            }
            if (response.getCode() != ResultCode.SUCCESS.getCode()) {
                throw new BusinessException(response.getCode(), response.getMessage());
            }
            return response.getData();
        } catch (FeignException.BadRequest missingDish) {
            return null;
        }
    }

    private String getMerchantName(Long merchantId) {
        var response = menuMerchantClient.getMerchant(merchantId);
        if (response == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (response.getCode() == ResultCode.MENU_MERCHANT_NOT_FOUND.getCode()) {
            return null;
        }
        if (response.getCode() != ResultCode.SUCCESS.getCode()) {
            throw new BusinessException(response.getCode(), response.getMessage());
        }
        return response.getData() == null ? null : response.getData().getName();
    }

    private boolean isWindowAcceptingOrders(Long merchantId) {
        var response = menuMerchantClient.getWindowHours(merchantId);
        if (response == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (response.getCode() == ResultCode.MENU_MERCHANT_NOT_FOUND.getCode()) {
            return false;
        }
        if (response.getCode() != ResultCode.SUCCESS.getCode() || response.getData() == null) {
            throw new BusinessException(response.getCode(), response.getMessage());
        }
        return Boolean.TRUE.equals(response.getData().getAcceptingOrders());
    }

    private static void copyAvailabilityTimes(SavedMealVO.Item response,
                                              MenuDailyMenuClient.MenuItemInfo menuItem) {
        if (menuItem != null) {
            response.setAvailabilityFrom(menuItem.getAvailabilityFrom());
            response.setAvailabilityUntil(menuItem.getAvailabilityUntil());
        }
    }

    private static int safeStock(Integer stockLeft) {
        return stockLeft == null ? 0 : Math.max(0, stockLeft);
    }

    private static void setUnavailable(SavedMealVO.Item response, int stockLeft, String status, String reason) {
        response.setStockLeft(stockLeft);
        response.setAvailable(false);
        response.setStatus(status);
        response.setReason(reason);
    }

    private static void requireUser(Long userId) {
        if (userId == null || userId <= 0) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }
    }
}
