package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.DailyMenuPublishRequest;
import com.canteen.menu.dto.DailyMenuVO;
import com.canteen.menu.dto.DailyAvailabilityVO;
import com.canteen.menu.dto.StockDeductRequest;
import com.canteen.menu.entity.DailyMenu;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DailyMenuMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.MerchantMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.Locale;
import java.util.*;

@Slf4j
@Service
@RequiredArgsConstructor
public class DailyMenuService {

    private static final Map<String, Set<String>> DIETARY_ALIASES = Map.of(
            "vegetarian", Set.of("vegetarian", "素食", "纯素", "vegan"),
            "vegan", Set.of("vegan", "纯素"),
            "gluten-free", Set.of("gluten-free", "无麸质"),
            "dairy-free", Set.of("dairy-free", "无乳", "无乳制品")
    );
    private static final Map<String, Set<String>> ALLERGEN_ALIASES = Map.of(
            "花生", Set.of("花生", "peanut", "peanuts"),
            "牛奶", Set.of("牛奶", "乳制品", "奶制品", "milk", "dairy"),
            "鸡蛋", Set.of("鸡蛋", "蛋类", "egg"),
            "麸质", Set.of("麸质", "含麸质", "小麦", "gluten", "wheat"),
            "大豆", Set.of("大豆", "黄豆", "soy", "soya", "soybean"),
            "甲壳类", Set.of("甲壳类", "虾", "蟹", "shellfish", "crustacean", "shrimp", "prawn", "crab")
    );

    private final DailyMenuMapper dailyMenuMapper;
    private final DailyMenuItemMapper dailyMenuItemMapper;
    private final DishMapper dishMapper;
    private final MerchantMapper merchantMapper;
    private final Clock clock;

    @Transactional
    public DailyMenuVO publishMenu(DailyMenuPublishRequest req) {
        validateSellPeriod(req);

        // 检查同日同商户是否已发布
        Long count = dailyMenuMapper.selectCount(
                new LambdaQueryWrapper<DailyMenu>()
                        .eq(DailyMenu::getMerchantId, req.getMerchantId())
                        .eq(DailyMenu::getBizDate, req.getBizDate()));
        if (count > 0) {
            throw new BusinessException(ResultCode.MENU_ALREADY_PUBLISHED);
        }

        Merchant merchant = merchantMapper.selectById(req.getMerchantId());
        if (merchant == null) {
            throw new BusinessException(ResultCode.MENU_MERCHANT_NOT_FOUND);
        }

        DailyMenu menu = new DailyMenu();
        menu.setMerchantId(req.getMerchantId());
        menu.setBizDate(req.getBizDate());
        menu.setSellStart(req.getSellStart());
        menu.setSellEnd(req.getSellEnd());
        dailyMenuMapper.insert(menu);

        // 菜单发布后，库存首次预扣减时由数据库载入 Redis。
        for (DailyMenuPublishRequest.MenuItem item : req.getItems()) {
            Dish dish = dishMapper.selectById(item.getDishId());
            if (dish == null || !req.getMerchantId().equals(dish.getMerchantId())) {
                throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND, "dishId=" + item.getDishId());
            }

            DailyMenuItem menuItem = new DailyMenuItem();
            menuItem.setDailyMenuId(menu.getId());
            menuItem.setDishId(item.getDishId());
            menuItem.setStockInit(item.getStockInit());
            menuItem.setStockLeft(item.getStockInit());
            menuItem.setSoldOut(false);
            menuItem.setAvailabilityFrom(req.getSellStart());
            menuItem.setAvailabilityUntil(req.getSellEnd());
            dailyMenuItemMapper.insert(menuItem);

        }

        log.info("Daily menu published: menuId={}, merchantId={}, date={}", menu.getId(), req.getMerchantId(), req.getBizDate());
        return getMenuDetail(menu.getId());
    }

    private void validateSellPeriod(DailyMenuPublishRequest req) {
        if (req == null || req.getSellStart() == null || req.getSellEnd() == null
                || !req.getSellEnd().isAfter(req.getSellStart())) {
            throw new BusinessException(40020, "开售时间必须早于停售时间");
        }
    }

    public DailyMenuVO getTodayMenu(Long merchantId) {
        return getTodayMenu(merchantId, null, null, false, null);
    }

    public DailyMenuVO getTodayMenu(Long merchantId, String dietaryTags, String excludedAllergens,
                                    boolean includeUnknownAllergens) {
        return getTodayMenu(merchantId, dietaryTags, excludedAllergens, includeUnknownAllergens, null);
    }

    public DailyMenuVO getTodayMenu(Long merchantId, String dietaryTags, String excludedAllergens,
                                    boolean includeUnknownAllergens, Integer maxPriceCents) {
        LocalDate today = LocalDate.now(clock);
        DailyMenu menu = dailyMenuMapper.selectOne(
                new LambdaQueryWrapper<DailyMenu>()
                        .eq(DailyMenu::getMerchantId, merchantId)
                        .eq(DailyMenu::getBizDate, today));
        if (menu == null) {
            return null;
        }
        DailyMenuVO result = getMenuDetail(menu.getId());
        Set<String> requiredTags = parseLabels(dietaryTags);
        Set<String> excluded = parseLabels(excludedAllergens);
        if (!requiredTags.isEmpty() || !excluded.isEmpty() || maxPriceCents != null) {
            result.setItems(result.getItems().stream().filter(item -> {
                if (maxPriceCents != null) {
                    if (item.getPriceCents() == null || item.getPriceCents() > maxPriceCents
                            || !Boolean.TRUE.equals(item.getAvailable())) {
                        return false;
                    }
                }
                // An allergen-filtered result is a list the diner can act on now. Keep
                // sold-out, delisted, and out-of-window dishes out of that result.
                if (!excluded.isEmpty() && !Boolean.TRUE.equals(item.getAvailable())) return false;
                Set<String> itemTags = parseLabels(item.getDietaryTags());
                if (!matchesAll(itemTags, requiredTags, DIETARY_ALIASES)) return false;
                if (excluded.isEmpty()) return true;
                if (!Boolean.TRUE.equals(item.getAllergenInfoProvided())) return includeUnknownAllergens;
                return !matchesAny(parseLabels(item.getAllergens()), excluded, ALLERGEN_ALIASES);
            }).toList());
        }
        return result;
    }

    public DailyAvailabilityVO getAvailability(Long merchantId, LocalDate date,
                                                LocalTime from, LocalTime until) {
        return getAvailability(merchantId, date, from, until, null);
    }

    public DailyAvailabilityVO getAvailability(Long merchantId, LocalDate date,
                                                LocalTime from, LocalTime until, Integer maxPriceCents) {
        Merchant merchant = merchantMapper.selectById(merchantId);
        if (merchant == null) {
            throw new BusinessException(ResultCode.MENU_MERCHANT_NOT_FOUND);
        }

        DailyMenu menu = dailyMenuMapper.selectOne(
                new LambdaQueryWrapper<DailyMenu>()
                        .eq(DailyMenu::getMerchantId, merchantId)
                        .eq(DailyMenu::getBizDate, date));
        if (menu == null) {
            return new DailyAvailabilityVO(merchantId, merchant.getName(), date, from, until, List.of());
        }

        List<DailyMenuItem> menuItems = dailyMenuItemMapper.findMerchantStocks(merchantId, date);
        Map<Long, Dish> dishesById = menuItems.isEmpty()
                ? Map.of()
                : dishMapper.selectBatchIds(menuItems.stream().map(DailyMenuItem::getDishId).distinct().toList())
                        .stream().collect(java.util.stream.Collectors.toMap(Dish::getId, dish -> dish));

        List<DailyAvailabilityVO.Item> items = new ArrayList<>();
        for (DailyMenuItem menuItem : menuItems) {
            LocalTime availabilityFrom = menuItem.getAvailabilityFrom() == null
                    ? menu.getSellStart() : menuItem.getAvailabilityFrom();
            LocalTime availabilityUntil = menuItem.getAvailabilityUntil() == null
                    ? menu.getSellEnd() : menuItem.getAvailabilityUntil();
            if (from.isBefore(availabilityFrom) || until.isAfter(availabilityUntil)) {
                continue;
            }

            Dish dish = dishesById.get(menuItem.getDishId());
            int stockLeft = menuItem.getStockLeft() == null ? 0 : menuItem.getStockLeft();
            int threshold = dish == null || dish.getThreshold() == null ? 5 : dish.getThreshold();
            boolean soldOut = stockLeft <= 0 || Boolean.TRUE.equals(menuItem.getSoldOut());
            String status;
            if (soldOut) {
                status = "SOLD_OUT";
            } else if (dish == null || !Integer.valueOf(1).equals(dish.getOnShelf())) {
                status = "UNAVAILABLE";
            } else if (stockLeft <= threshold) {
                status = "LOW_STOCK";
            } else {
                status = "AVAILABLE";
            }
            boolean available = "AVAILABLE".equals(status) || "LOW_STOCK".equals(status);
            if (maxPriceCents != null && (!available || dish == null || dish.getPriceCents() == null
                    || dish.getPriceCents() > maxPriceCents)) {
                continue;
            }
            items.add(new DailyAvailabilityVO.Item(
                    menuItem.getDishId(), dish == null ? "" : dish.getName(),
                    dish == null || dish.getPriceCents() == null ? 0 : dish.getPriceCents(),
                    stockLeft, status, available, menuItem.getUpdatedAt()));
        }

        return new DailyAvailabilityVO(merchantId, merchant.getName(), date, from, until, items);
    }

    public DailyMenuVO getMenuDetail(Long menuId) {
        DailyMenu menu = dailyMenuMapper.selectById(menuId);
        if (menu == null) return null;

        Merchant merchant = merchantMapper.selectById(menu.getMerchantId());

        List<DailyMenuItem> items = dailyMenuItemMapper.selectList(
                new LambdaQueryWrapper<DailyMenuItem>().eq(DailyMenuItem::getDailyMenuId, menuId));

        DailyMenuVO vo = new DailyMenuVO();
        vo.setId(menu.getId());
        vo.setMerchantId(menu.getMerchantId());
        vo.setMerchantName(merchant != null ? merchant.getName() : "");
        vo.setBizDate(menu.getBizDate());
        vo.setSellStart(menu.getSellStart());
        vo.setSellEnd(menu.getSellEnd());

        List<DailyMenuVO.MenuItemVO> itemVOs = new ArrayList<>();
        for (DailyMenuItem item : items) {
            Dish dish = dishMapper.selectById(item.getDishId());
            DailyMenuVO.MenuItemVO itemVO = new DailyMenuVO.MenuItemVO();
            itemVO.setDishId(item.getDishId());
            itemVO.setDishName(dish != null ? dish.getName() : "");
            if (dish == null) {
                itemVO.setPriceCents(0);
            } else {
                itemVO.setPriceCents(dish.getPriceCents());
            }
            if (dish != null) {
                itemVO.setIngredients(dish.getIngredients());
                itemVO.setAllergens(dish.getAllergens());
                itemVO.setDietaryTags(dish.getDietaryTags());
                itemVO.setAllergenInfoProvided(Boolean.TRUE.equals(dish.getAllergenInfoProvided()));
                itemVO.setCaloriesKcal(dish.getCaloriesKcal());
                itemVO.setProteinGrams(dish.getProteinGrams());
                itemVO.setCarbsGrams(dish.getCarbsGrams());
                itemVO.setFatGrams(dish.getFatGrams());
                itemVO.setFiberGrams(dish.getFiberGrams());
                itemVO.setSodiumMg(dish.getSodiumMg());
                itemVO.setSugarGrams(dish.getSugarGrams());
            }
            itemVO.setStockInit(item.getStockInit());
            itemVO.setStockLeft(item.getStockLeft());
            itemVO.setSoldOut(Boolean.TRUE.equals(item.getSoldOut()));
            LocalTime availableFrom = item.getAvailabilityFrom() == null ? menu.getSellStart() : item.getAvailabilityFrom();
            LocalTime availableUntil = item.getAvailabilityUntil() == null ? menu.getSellEnd() : item.getAvailabilityUntil();
            itemVO.setAvailabilityFrom(availableFrom);
            itemVO.setAvailabilityUntil(availableUntil);
            LocalTime now = LocalTime.now(clock);
            boolean inWindow = (availableFrom == null || !now.isBefore(availableFrom))
                    && (availableUntil == null || now.isBefore(availableUntil));
            itemVO.setAvailable(dish != null && Integer.valueOf(1).equals(dish.getOnShelf())
                    && item.getStockLeft() != null && item.getStockLeft() > 0
                    && !Boolean.TRUE.equals(item.getSoldOut()) && inWindow);
            itemVOs.add(itemVO);
        }
        vo.setItems(itemVOs);
        return vo;
    }

    private Set<String> parseLabels(String labels) {
        if (labels == null || labels.isBlank()) return Set.of();
        Set<String> parsed = new HashSet<>();
        for (String label : labels.split("[,，、;；|]")) {
            String normalized = label.trim().toLowerCase(Locale.ROOT);
            if (!normalized.isEmpty()) parsed.add(normalized);
        }
        return parsed;
    }

    private boolean matchesAll(Set<String> declared, Set<String> requested, Map<String, Set<String>> aliases) {
        return requested.stream().allMatch(value -> {
            Set<String> values = aliases.getOrDefault(value, Set.of(value));
            return declared.stream().anyMatch(values::contains);
        });
    }

    private boolean matchesAny(Set<String> declared, Set<String> requested, Map<String, Set<String>> aliases) {
        return requested.stream().anyMatch(value -> {
            Set<String> values = aliases.getOrDefault(value, aliases.values().stream()
                    .filter(aliasValues -> aliasValues.contains(value))
                    .findFirst()
                    .orElse(Set.of(value)));
            return declared.stream().anyMatch(label -> values.stream().anyMatch(label::contains));
        });
    }
}
