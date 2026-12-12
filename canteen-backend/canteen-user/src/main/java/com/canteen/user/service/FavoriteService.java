package com.canteen.user.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.user.dto.FavoriteVO;
import com.canteen.user.entity.FavoriteDish;
import com.canteen.user.feign.MenuDishClient;
import com.canteen.user.feign.MenuInventoryClient;
import com.canteen.user.feign.MenuMerchantClient;
import com.canteen.user.mapper.FavoriteDishMapper;
import feign.FeignException;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalTime;
import java.util.List;
import java.util.Objects;

@Service
@RequiredArgsConstructor
public class FavoriteService {

    private final FavoriteDishMapper favoriteDishMapper;
    private final MenuDishClient menuDishClient;
    private final MenuInventoryClient menuInventoryClient;
    private final MenuMerchantClient menuMerchantClient;

    public List<FavoriteVO> listFavorites(Long userId) {
        requireUser(userId);
        return favoriteDishMapper.selectList(new LambdaQueryWrapper<FavoriteDish>()
                        .eq(FavoriteDish::getUserId, userId)
                        .orderByDesc(FavoriteDish::getCreatedAt)
                        .orderByDesc(FavoriteDish::getId))
                .stream()
                .map(this::favoriteView)
                .toList();
    }

    @Transactional
    public FavoriteVO addFavorite(Long userId, Long dishId, Long merchantId) {
        requireUser(userId);
        if (dishId == null || dishId <= 0 || merchantId == null || merchantId <= 0) {
            throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        }

        MenuDishClient.DishInfo dish = getDish(dishId);
        if (dish == null || !Objects.equals(dish.getMerchantId(), merchantId)) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }

        FavoriteDish favorite = favoriteDishMapper.selectOne(new LambdaQueryWrapper<FavoriteDish>()
                .eq(FavoriteDish::getUserId, userId)
                .eq(FavoriteDish::getDishId, dishId));
        if (favorite == null) {
            favorite = new FavoriteDish();
            favorite.setUserId(userId);
            favorite.setDishId(dishId);
            favorite.setMerchantId(merchantId);
            favorite.setDishNameSnapshot(dish.getName());
            try {
                favoriteDishMapper.insert(favorite);
            } catch (DuplicateKeyException duplicate) {
                favorite = favoriteDishMapper.selectOne(new LambdaQueryWrapper<FavoriteDish>()
                        .eq(FavoriteDish::getUserId, userId)
                        .eq(FavoriteDish::getDishId, dishId));
                if (favorite == null) {
                    throw duplicate;
                }
            }
        } else {
            favorite.setMerchantId(merchantId);
            favorite.setDishNameSnapshot(dish.getName());
            favoriteDishMapper.updateById(favorite);
        }
        return favoriteView(favorite);
    }

    public void removeFavorite(Long userId, Long dishId) {
        requireUser(userId);
        if (dishId == null || dishId <= 0) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        favoriteDishMapper.delete(new LambdaQueryWrapper<FavoriteDish>()
                .eq(FavoriteDish::getUserId, userId)
                .eq(FavoriteDish::getDishId, dishId));
    }

    private FavoriteVO favoriteView(FavoriteDish favorite) {
        MenuDishClient.DishInfo dish = getDish(favorite.getDishId());
        CurrentAvailability availability = currentAvailability(dish, favorite.getMerchantId());
        MenuMerchantClient.MerchantInfo merchant = getMerchant(favorite.getMerchantId());
        if (merchant == null && availability.available()) {
            availability = new CurrentAvailability(availability.stockLeft(), false, availability.availabilityFrom(),
                    availability.availabilityUntil(), "WINDOW_CLOSED", "窗口已下线");
        } else if (merchant != null && (availability.available()
                || "OUT_OF_SUPPLY_WINDOW".equals(availability.status()))) {
            MenuMerchantClient.WindowHoursStatus window = getWindowHours(favorite.getMerchantId());
            if ("PAUSED".equalsIgnoreCase(window.getStatus())) {
                String reason = window.getPauseReason();
                availability = new CurrentAvailability(availability.stockLeft(), false,
                        availability.availabilityFrom(), availability.availabilityUntil(), "WINDOW_PAUSED",
                        reason == null || reason.isBlank() ? "窗口临时暂停接单" : reason);
            } else if (availability.available() && !Boolean.TRUE.equals(window.getAcceptingOrders())) {
                availability = new CurrentAvailability(availability.stockLeft(), false,
                        availability.availabilityFrom(), availability.availabilityUntil(), "WINDOW_CLOSED",
                        "窗口当前未营业");
            }
        }

        FavoriteVO response = new FavoriteVO();
        response.setDishId(favorite.getDishId());
        response.setMerchantId(favorite.getMerchantId());
        response.setMerchantName(merchant == null ? null : merchant.getName());
        response.setCounterId(merchant == null ? null : merchant.getCounterId());
        response.setDishName(dish != null && dish.getName() != null && !dish.getName().isBlank()
                ? dish.getName() : favorite.getDishNameSnapshot());
        response.setCurrentPriceCents(dish == null ? null : dish.getPriceCents());
        response.setStockLeft(availability.stockLeft());
        response.setAvailable(availability.available());
        response.setAvailabilityStatus(availability.status());
        response.setAvailabilityFrom(availability.availabilityFrom());
        response.setAvailabilityUntil(availability.availabilityUntil());
        response.setReason(availability.reason());
        return response;
    }

    private MenuMerchantClient.MerchantInfo getMerchant(Long merchantId) {
        var response = menuMerchantClient.getMerchant(merchantId);
        if (response == null || response.getCode() != ResultCode.SUCCESS.getCode()) {
            if (response != null && response.getCode() == ResultCode.MENU_MERCHANT_NOT_FOUND.getCode()) {
                return null;
            }
            if (response == null) {
                throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            }
            throw new BusinessException(response.getCode(), response.getMessage());
        }
        return response.getData();
    }

    private MenuMerchantClient.WindowHoursStatus getWindowHours(Long merchantId) {
        var response = menuMerchantClient.getWindowHours(merchantId);
        if (response == null || response.getCode() != ResultCode.SUCCESS.getCode() || response.getData() == null) {
            if (response == null) {
                throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            }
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

    private CurrentAvailability currentAvailability(MenuDishClient.DishInfo dish, Long expectedMerchantId) {
        if (dish == null) {
            return new CurrentAvailability(0, false, null, null, "DISCONTINUED", "菜品已下架或已删除");
        }

        MenuInventoryClient.InventoryInfo inventory;
        try {
            var response = menuInventoryClient.getInventory(dish.getId());
            if (response == null) {
                throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            }
            if (response.getCode() == ResultCode.MENU_DISH_NOT_FOUND.getCode()) {
                return new CurrentAvailability(0, false, null, null, "OUT_OF_STOCK", "今日没有可售库存");
            }
            if (response.getCode() != ResultCode.SUCCESS.getCode()) {
                throw new BusinessException(response.getCode(), response.getMessage());
            }
            inventory = response.getData();
        } catch (FeignException.BadRequest missingInventory) {
            return new CurrentAvailability(0, false, null, null, "OUT_OF_STOCK", "今日没有可售库存");
        }
        if (inventory == null) {
            return new CurrentAvailability(0, false, null, null, "OUT_OF_STOCK", "今日没有可售库存");
        }

        int stockLeft = inventory.getStockLeft() == null ? 0 : Math.max(0, inventory.getStockLeft());
        LocalTime availabilityFrom = inventory.getAvailabilityFrom();
        LocalTime availabilityUntil = inventory.getAvailabilityUntil();
        if (expectedMerchantId != null && dish.getMerchantId() != null
                && !Objects.equals(expectedMerchantId, dish.getMerchantId())) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil,
                    "NOT_ON_SALE", "菜品已不属于原窗口");
        }
        if (!Integer.valueOf(1).equals(dish.getOnShelf())) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil,
                    "NOT_ON_SALE", "菜品已停售");
        }
        if (Boolean.FALSE.equals(inventory.getOnTodayMenu())) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil,
                    "NOT_ON_MENU", "今日未供应");
        }
        if (Boolean.TRUE.equals(inventory.getSoldOut()) || stockLeft == 0) {
            return new CurrentAvailability(stockLeft, false, availabilityFrom, availabilityUntil,
                    "SOLD_OUT", "今日已售罄");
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

    private record CurrentAvailability(int stockLeft, boolean available,
                                       LocalTime availabilityFrom, LocalTime availabilityUntil,
                                       String status, String reason) {
    }
}
