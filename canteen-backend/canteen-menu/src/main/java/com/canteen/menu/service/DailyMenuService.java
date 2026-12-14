package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.DailyMenuPublishRequest;
import com.canteen.menu.dto.DailyMenuVO;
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

    private static final Set<String> VEGETARIAN_ALIASES = Set.of("vegetarian", "素食", "vegan", "纯素");
    private static final Set<String> VEGAN_ALIASES = Set.of("vegan", "纯素");
    private static final Set<String> GLUTEN_FREE_ALIASES = Set.of("gluten-free", "无麸质");
    private static final Set<String> DAIRY_FREE_ALIASES = Set.of("dairy-free", "无乳", "无乳制品");
    private static final Map<String, Set<String>> DIETARY_ALIASES = Map.ofEntries(
            Map.entry("vegetarian", VEGETARIAN_ALIASES),
            Map.entry("素食", VEGETARIAN_ALIASES),
            Map.entry("vegan", VEGAN_ALIASES),
            Map.entry("纯素", VEGAN_ALIASES),
            Map.entry("gluten-free", GLUTEN_FREE_ALIASES),
            Map.entry("无麸质", GLUTEN_FREE_ALIASES),
            Map.entry("dairy-free", DAIRY_FREE_ALIASES),
            Map.entry("无乳", DAIRY_FREE_ALIASES),
            Map.entry("无乳制品", DAIRY_FREE_ALIASES)
    );
    private static final Set<String> PEANUT_ALIASES = Set.of("花生", "含花生", "peanut", "peanuts");
    private static final Set<String> MILK_ALIASES = Set.of(
            "牛奶", "含牛奶", "乳制品", "含乳制品", "奶制品", "含奶制品", "milk", "dairy");
    private static final Set<String> EGG_ALIASES = Set.of("鸡蛋", "含鸡蛋", "蛋类", "egg", "eggs");
    private static final Set<String> GLUTEN_ALIASES = Set.of("麸质", "含麸质", "小麦", "gluten", "wheat");
    private static final Set<String> SOY_ALIASES = Set.of(
            "大豆", "含大豆", "黄豆", "含黄豆", "soy", "soya", "soybean", "soybeans");
    private static final Set<String> SHELLFISH_ALIASES = Set.of(
            "甲壳类", "含甲壳类", "虾", "含虾", "蟹", "含蟹", "shellfish", "crustacean", "crustaceans",
            "shrimp", "shrimps", "prawn", "prawns", "crab", "crabs");
    private static final Map<String, Set<String>> ALLERGEN_ALIASES = Map.ofEntries(
            Map.entry("花生", PEANUT_ALIASES),
            Map.entry("含花生", PEANUT_ALIASES),
            Map.entry("peanut", PEANUT_ALIASES),
            Map.entry("peanuts", PEANUT_ALIASES),
            Map.entry("牛奶", MILK_ALIASES),
            Map.entry("含牛奶", MILK_ALIASES),
            Map.entry("乳制品", MILK_ALIASES),
            Map.entry("含乳制品", MILK_ALIASES),
            Map.entry("奶制品", MILK_ALIASES),
            Map.entry("含奶制品", MILK_ALIASES),
            Map.entry("milk", MILK_ALIASES),
            Map.entry("dairy", MILK_ALIASES),
            Map.entry("鸡蛋", EGG_ALIASES),
            Map.entry("含鸡蛋", EGG_ALIASES),
            Map.entry("蛋类", EGG_ALIASES),
            Map.entry("egg", EGG_ALIASES),
            Map.entry("eggs", EGG_ALIASES),
            Map.entry("麸质", GLUTEN_ALIASES),
            Map.entry("含麸质", GLUTEN_ALIASES),
            Map.entry("小麦", GLUTEN_ALIASES),
            Map.entry("gluten", GLUTEN_ALIASES),
            Map.entry("wheat", GLUTEN_ALIASES),
            Map.entry("大豆", SOY_ALIASES),
            Map.entry("含大豆", SOY_ALIASES),
            Map.entry("黄豆", SOY_ALIASES),
            Map.entry("含黄豆", SOY_ALIASES),
            Map.entry("soy", SOY_ALIASES),
            Map.entry("soya", SOY_ALIASES),
            Map.entry("soybean", SOY_ALIASES),
            Map.entry("soybeans", SOY_ALIASES),
            Map.entry("甲壳类", SHELLFISH_ALIASES),
            Map.entry("含甲壳类", SHELLFISH_ALIASES),
            Map.entry("虾", SHELLFISH_ALIASES),
            Map.entry("含虾", SHELLFISH_ALIASES),
            Map.entry("蟹", SHELLFISH_ALIASES),
            Map.entry("含蟹", SHELLFISH_ALIASES),
            Map.entry("shellfish", SHELLFISH_ALIASES),
            Map.entry("crustacean", SHELLFISH_ALIASES),
            Map.entry("crustaceans", SHELLFISH_ALIASES),
            Map.entry("shrimp", SHELLFISH_ALIASES),
            Map.entry("shrimps", SHELLFISH_ALIASES),
            Map.entry("prawn", SHELLFISH_ALIASES),
            Map.entry("prawns", SHELLFISH_ALIASES),
            Map.entry("crab", SHELLFISH_ALIASES),
            Map.entry("crabs", SHELLFISH_ALIASES)
    );

    private final DailyMenuMapper dailyMenuMapper;
    private final DailyMenuItemMapper dailyMenuItemMapper;
    private final DishMapper dishMapper;
    private final MerchantMapper merchantMapper;
    private final Clock clock;

    @Transactional
    public DailyMenuVO publishMenu(DailyMenuPublishRequest req) {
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

    public DailyMenuVO getTodayMenu(Long merchantId) {
        return getTodayMenu(merchantId, null, null, false);
    }

    public DailyMenuVO getTodayMenu(Long merchantId, String dietaryTags, String excludedAllergens,
                                    boolean includeUnknownAllergens) {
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
        if (!requiredTags.isEmpty() || !excluded.isEmpty()) {
            result.setItems(result.getItems().stream().filter(item -> {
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
            itemVO.setPriceCents(dish != null ? dish.getPriceCents() : 0);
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
            Set<String> values = aliases.getOrDefault(value, Set.of(value));
            return declared.stream().anyMatch(values::contains);
        });
    }
}
