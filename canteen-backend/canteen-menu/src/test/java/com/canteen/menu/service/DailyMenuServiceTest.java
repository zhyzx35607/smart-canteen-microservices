package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.entity.DailyMenu;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DailyMenuMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.MerchantMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class DailyMenuServiceTest {

    @BeforeAll
    static void initializeDailyMenuLambdaMetadata() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), "test"), DailyMenu.class);
    }

    private DailyMenuService service;

    private final Clock clock = Clock.system(ZoneId.of("Asia/Shanghai"));

    @Mock
    private DailyMenuMapper menuMapper;

    @Mock
    private DailyMenuItemMapper itemMapper;

    @Mock
    private DishMapper dishMapper;

    @Mock
    private MerchantMapper merchantMapper;

    @BeforeEach
    void setUp() {
        service = new DailyMenuService(menuMapper, itemMapper, dishMapper, merchantMapper, clock);
    }

    @Test
    void menuDetailIncludesDishIngredientsAllergensAndNutrition() {
        DailyMenu menu = new DailyMenu();
        menu.setId(4L);
        menu.setMerchantId(1L);
        menu.setBizDate(LocalDate.now(clock));
        when(menuMapper.selectById(4L)).thenReturn(menu);

        Merchant merchant = new Merchant();
        merchant.setName("Main canteen");
        when(merchantMapper.selectById(1L)).thenReturn(merchant);

        DailyMenuItem item = new DailyMenuItem();
        item.setDishId(2L);
        item.setStockInit(12);
        item.setStockLeft(9);
        when(itemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));

        Dish dish = new Dish();
        dish.setName("Peanut noodles");
        dish.setPriceCents(900);
        dish.setIngredients("noodles, peanuts");
        dish.setAllergens("peanuts");
        dish.setCaloriesKcal(new BigDecimal("520"));
        dish.setProteinGrams(new BigDecimal("18"));
        when(dishMapper.selectById(2L)).thenReturn(dish);

        var menuItem = service.getMenuDetail(4L).getItems().get(0);

        assertEquals("noodles, peanuts", menuItem.getIngredients());
        assertEquals("peanuts", menuItem.getAllergens());
        assertEquals(new BigDecimal("520"), menuItem.getCaloriesKcal());
        assertEquals(new BigDecimal("18"), menuItem.getProteinGrams());
    }

    @Test
    void todayMenuMaximumPriceUsesCurrentDishPriceAndIncludesBoundary() {
        DailyMenu menu = new DailyMenu();
        menu.setId(4L);
        menu.setMerchantId(1L);
        menu.setBizDate(LocalDate.now(clock));
        when(menuMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(menu);
        when(menuMapper.selectById(4L)).thenReturn(menu);
        when(merchantMapper.selectById(1L)).thenReturn(new Merchant());

        DailyMenuItem affordableItem = new DailyMenuItem();
        affordableItem.setDishId(1L);
        DailyMenuItem expensiveItem = new DailyMenuItem();
        expensiveItem.setDishId(2L);
        when(itemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(affordableItem, expensiveItem));

        Dish affordableDish = new Dish();
        affordableDish.setName("Rice bowl");
        affordableDish.setPriceCents(900);
        Dish expensiveDish = new Dish();
        expensiveDish.setName("Premium bowl");
        expensiveDish.setPriceCents(901);
        when(dishMapper.selectById(1L)).thenReturn(affordableDish);
        when(dishMapper.selectById(2L)).thenReturn(expensiveDish);

        var filtered = service.getTodayMenu(1L, null, null, false, 900);

        assertEquals(List.of(1L), filtered.getItems().stream().map(item -> item.getDishId()).toList());
        assertEquals(900, filtered.getItems().get(0).getPriceCents());
    }

    @Test
    void dietaryFilterExcludesDeclaredAllergensAndLetsDinerChooseUnknownDeclarations() {
        DailyMenu menu = new DailyMenu();
        menu.setId(4L);
        menu.setMerchantId(1L);
        menu.setBizDate(LocalDate.now(clock));
        when(menuMapper.selectById(4L)).thenReturn(menu);
        when(menuMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(menu);
        when(merchantMapper.selectById(1L)).thenReturn(new Merchant());

        DailyMenuItem declaredItem = new DailyMenuItem();
        declaredItem.setDishId(1L);
        declaredItem.setStockLeft(5);
        DailyMenuItem unknownItem = new DailyMenuItem();
        unknownItem.setDishId(2L);
        unknownItem.setStockLeft(5);
        DailyMenuItem offShelfItem = new DailyMenuItem();
        offShelfItem.setDishId(3L);
        offShelfItem.setStockLeft(5);
        DailyMenuItem soldOutItem = new DailyMenuItem();
        soldOutItem.setDishId(4L);
        soldOutItem.setStockLeft(0);
        soldOutItem.setSoldOut(true);
        DailyMenuItem nonVegetarianItem = new DailyMenuItem();
        nonVegetarianItem.setDishId(5L);
        nonVegetarianItem.setStockLeft(5);
        DailyMenuItem englishAllergenItem = new DailyMenuItem();
        englishAllergenItem.setDishId(6L);
        englishAllergenItem.setStockLeft(5);
        when(itemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(declaredItem, unknownItem, offShelfItem, soldOutItem, nonVegetarianItem,
                        englishAllergenItem));

        Dish declaredDish = new Dish();
        declaredDish.setName("Vegetarian bowl");
        declaredDish.setPriceCents(850);
        declaredDish.setDietaryTags("vegetarian,gluten-free");
        declaredDish.setAllergens("含花生");
        declaredDish.setAllergenInfoProvided(true);
        declaredDish.setOnShelf(1);
        Dish unknownDish = new Dish();
        unknownDish.setName("Vegetarian soup");
        unknownDish.setPriceCents(700);
        unknownDish.setDietaryTags("vegetarian");
        unknownDish.setAllergenInfoProvided(false);
        unknownDish.setOnShelf(1);
        Dish offShelfDish = new Dish();
        offShelfDish.setName("Unavailable bowl");
        offShelfDish.setPriceCents(600);
        offShelfDish.setDietaryTags("vegetarian");
        offShelfDish.setAllergens("");
        offShelfDish.setAllergenInfoProvided(true);
        offShelfDish.setOnShelf(0);
        Dish soldOutDish = new Dish();
        soldOutDish.setName("Sold out bowl");
        soldOutDish.setPriceCents(650);
        soldOutDish.setDietaryTags("vegetarian");
        soldOutDish.setAllergens("");
        soldOutDish.setAllergenInfoProvided(true);
        soldOutDish.setOnShelf(1);
        Dish nonVegetarianDish = new Dish();
        nonVegetarianDish.setName("Non-vegetarian bowl");
        nonVegetarianDish.setPriceCents(750);
        nonVegetarianDish.setDietaryTags("非素食");
        nonVegetarianDish.setAllergens("");
        nonVegetarianDish.setAllergenInfoProvided(true);
        nonVegetarianDish.setOnShelf(1);
        Dish englishAllergenDish = new Dish();
        englishAllergenDish.setName("Peanut bowl");
        englishAllergenDish.setPriceCents(800);
        englishAllergenDish.setDietaryTags("vegetarian");
        englishAllergenDish.setAllergens("peanuts");
        englishAllergenDish.setAllergenInfoProvided(true);
        englishAllergenDish.setOnShelf(1);
        when(dishMapper.selectById(1L)).thenReturn(declaredDish);
        when(dishMapper.selectById(2L)).thenReturn(unknownDish);
        when(dishMapper.selectById(3L)).thenReturn(offShelfDish);
        when(dishMapper.selectById(4L)).thenReturn(soldOutDish);
        when(dishMapper.selectById(5L)).thenReturn(nonVegetarianDish);
        when(dishMapper.selectById(6L)).thenReturn(englishAllergenDish);

        var safeOnly = service.getTodayMenu(1L, "vegetarian", "peanuts", false);
        var includingUnknown = service.getTodayMenu(1L, "vegetarian", "peanuts", true);
        var chineseRequest = service.getTodayMenu(1L, "vegetarian", "花生", false);

        assertTrue(safeOnly.getItems().isEmpty());
        assertFalse(safeOnly.getItems().stream().anyMatch(i -> i.getDishName().equals("Non-vegetarian bowl")));
        assertEquals(List.of("Vegetarian soup"), includingUnknown.getItems().stream()
                .map(i -> i.getDishName()).toList());
        assertFalse(includingUnknown.getItems().stream()
                .anyMatch(i -> i.getDishName().equals("Unavailable bowl") || i.getDishName().equals("Sold out bowl")
                        || i.getDishName().equals("Peanut bowl")));
        assertFalse(includingUnknown.getItems().get(0).getAllergenInfoProvided());
        assertTrue(chineseRequest.getItems().isEmpty());
    }

    @Test
    void glutenFilterMatchesSeedLabelContainingGluten() {
        DailyMenu menu = new DailyMenu();
        menu.setId(4L);
        menu.setMerchantId(1L);
        menu.setBizDate(LocalDate.now(clock));
        when(menuMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(menu);
        when(menuMapper.selectById(4L)).thenReturn(menu);
        when(merchantMapper.selectById(1L)).thenReturn(new Merchant());

        DailyMenuItem item = new DailyMenuItem();
        item.setDishId(2L);
        item.setStockLeft(5);
        when(itemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));

        Dish dish = new Dish();
        dish.setName("Beef noodles");
        dish.setPriceCents(900);
        dish.setAllergens("花生、含麸质");
        dish.setAllergenInfoProvided(true);
        dish.setOnShelf(1);
        when(dishMapper.selectById(2L)).thenReturn(dish);

        var filtered = service.getTodayMenu(1L, null, "麸质", false);

        assertTrue(filtered.getItems().isEmpty());
    }

    @Test
    void maxPriceFilterIncludesBoundaryAndExcludesMoreExpensiveOrUnknownPrices() {
        DailyMenu menu = new DailyMenu();
        menu.setId(4L);
        menu.setMerchantId(1L);
        menu.setBizDate(LocalDate.now(clock));
        when(menuMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(menu);
        when(menuMapper.selectById(4L)).thenReturn(menu);
        when(merchantMapper.selectById(1L)).thenReturn(new Merchant());

        List<DailyMenuItem> items = new ArrayList<>();
        for (long dishId = 1; dishId <= 5; dishId++) {
            DailyMenuItem item = new DailyMenuItem();
            item.setDishId(dishId);
            item.setStockLeft(5);
            items.add(item);
        }
        when(itemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(items);

        when(dishMapper.selectById(1L)).thenReturn(menuDish("Affordable bowl", 800));
        when(dishMapper.selectById(2L)).thenReturn(menuDish("Boundary bowl", 1000));
        when(dishMapper.selectById(3L)).thenReturn(menuDish("Over-budget bowl", 1001));
        when(dishMapper.selectById(4L)).thenReturn(menuDish("Unpriced bowl", null));
        when(dishMapper.selectById(5L)).thenReturn(null);

        var filtered = service.getTodayMenu(1L, null, null, false, 1000);

        assertEquals(List.of("Affordable bowl", "Boundary bowl"), filtered.getItems().stream()
                .map(item -> item.getDishName()).toList());
    }

    @Test
    void availabilityFiltersByMerchantDateAndRequestedTimeRangeAndReportsStockStatuses() {
        long merchantId = 7L;
        LocalDate date = LocalDate.of(2026, 12, 15);
        LocalTime from = LocalTime.of(10, 0);
        LocalTime until = LocalTime.of(11, 0);
        LocalDateTime updatedAt = LocalDateTime.of(2026, 12, 15, 9, 58);

        Merchant merchant = new Merchant();
        merchant.setName("North counter");
        when(merchantMapper.selectById(merchantId)).thenReturn(merchant);

        DailyMenu menu = new DailyMenu();
        menu.setId(71L);
        menu.setMerchantId(merchantId);
        menu.setBizDate(date);
        menu.setSellStart(LocalTime.of(8, 0));
        menu.setSellEnd(LocalTime.of(16, 0));
        when(menuMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(menu);

        DailyMenuItem soldOut = availabilityItem(1L, 0, LocalTime.of(8, 0), LocalTime.of(16, 0), updatedAt);
        DailyMenuItem lowStock = availabilityItem(2L, 4, LocalTime.of(9, 0), LocalTime.of(12, 0), updatedAt);
        DailyMenuItem available = availabilityItem(3L, 12, LocalTime.of(9, 0), LocalTime.of(12, 0), updatedAt);
        DailyMenuItem unavailable = availabilityItem(4L, 12, LocalTime.of(9, 0), LocalTime.of(12, 0), updatedAt);
        DailyMenuItem outsideRange = availabilityItem(5L, 12, LocalTime.of(11, 0), LocalTime.of(15, 0), updatedAt);
        when(itemMapper.findMerchantStocks(merchantId, date))
                .thenReturn(List.of(soldOut, lowStock, available, unavailable, outsideRange));

        Dish soldOutDish = availabilityDish(1L, "Sold out bowl", 800, 5, 1);
        Dish lowStockDish = availabilityDish(2L, "Low-stock soup", 650, 5, 1);
        Dish availableDish = availabilityDish(3L, "Rice plate", 1100, 5, 1);
        Dish unavailableDish = availabilityDish(4L, "Delisted noodle", 900, 5, 0);
        Dish outsideRangeDish = availabilityDish(5L, "Later snack", 500, 5, 1);
        when(dishMapper.selectBatchIds(anyCollection())).thenReturn(List.of(
                soldOutDish, lowStockDish, availableDish, unavailableDish, outsideRangeDish));

        var result = service.getAvailability(merchantId, date, from, until);

        assertEquals(merchantId, result.merchantId());
        assertEquals("North counter", result.merchantName());
        assertEquals(date, result.date());
        assertEquals(from, result.from());
        assertEquals(until, result.until());
        assertEquals(4, result.items().size(), "items outside the requested time range must be excluded");
        Map<Long, ?> itemsByDishId = result.items().stream()
                .collect(Collectors.toMap(item -> item.dishId(), item -> item));
        assertEquals("SOLD_OUT", result.items().get(0).status());
        assertEquals(false, result.items().get(0).available());
        assertEquals("Sold out bowl", result.items().get(0).name());
        assertEquals(800, result.items().get(0).priceCents());
        assertEquals(0, result.items().get(0).stockLeft());
        assertEquals(updatedAt, result.items().get(0).updatedAt());
        assertEquals("LOW_STOCK", result.items().get(1).status());
        assertEquals(true, result.items().get(1).available());
        assertEquals("AVAILABLE", result.items().get(2).status());
        assertEquals("UNAVAILABLE", result.items().get(3).status());
        assertEquals(false, result.items().get(3).available());
        assertFalse(itemsByDishId.containsKey(5L));

        ArgumentCaptor<LambdaQueryWrapper<DailyMenu>> menuQuery = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(menuMapper).selectOne(menuQuery.capture());
        menuQuery.getValue().getSqlSegment();
        assertTrue(menuQuery.getValue().getParamNameValuePairs().containsValue(merchantId));
        assertTrue(menuQuery.getValue().getParamNameValuePairs().containsValue(date));
        verify(itemMapper).findMerchantStocks(merchantId, date);
    }

    @Test
    void availabilityForExistingMerchantWithoutMenuReturnsEmptyItems() {
        long merchantId = 7L;
        LocalDate date = LocalDate.of(2026, 12, 16);
        Merchant merchant = new Merchant();
        merchant.setName("North counter");
        when(merchantMapper.selectById(merchantId)).thenReturn(merchant);
        when(menuMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);

        var result = service.getAvailability(merchantId, date, LocalTime.of(10, 0), LocalTime.of(11, 0));

        assertNotNull(result);
        assertEquals(List.of(), result.items());
        assertEquals(date, result.date());
        verifyNoInteractions(itemMapper, dishMapper);
    }

    @Test
    void availabilityRejectsUnknownMerchantBeforeQueryingMenus() {
        long unknownMerchantId = 404L;
        when(merchantMapper.selectById(unknownMerchantId)).thenReturn(null);

        BusinessException exception = assertThrows(BusinessException.class,
                () -> service.getAvailability(unknownMerchantId, LocalDate.of(2026, 12, 15),
                        LocalTime.of(10, 0), LocalTime.of(11, 0)));

        assertEquals(ResultCode.MENU_MERCHANT_NOT_FOUND.getCode(), exception.getCode());
        verifyNoInteractions(menuMapper, itemMapper, dishMapper);
    }

    private DailyMenuItem availabilityItem(long dishId, int stockLeft, LocalTime from,
                                           LocalTime until, LocalDateTime updatedAt) {
        DailyMenuItem item = new DailyMenuItem();
        item.setDishId(dishId);
        item.setStockLeft(stockLeft);
        item.setAvailabilityFrom(from);
        item.setAvailabilityUntil(until);
        item.setUpdatedAt(updatedAt);
        return item;
    }

    private Dish availabilityDish(long id, String name, int priceCents, int threshold, int onShelf) {
        Dish dish = new Dish();
        dish.setId(id);
        dish.setName(name);
        dish.setPriceCents(priceCents);
        dish.setThreshold(threshold);
        dish.setOnShelf(onShelf);
        return dish;
    }

    private Dish menuDish(String name, Integer priceCents) {
        Dish dish = new Dish();
        dish.setName(name);
        dish.setPriceCents(priceCents);
        dish.setOnShelf(1);
        return dish;
    }
}
