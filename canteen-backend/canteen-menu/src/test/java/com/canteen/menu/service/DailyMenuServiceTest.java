package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.menu.entity.DailyMenu;
import com.canteen.menu.entity.DailyMenuItem;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DailyMenuMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.MerchantMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class DailyMenuServiceTest {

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
        when(itemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(declaredItem, unknownItem, offShelfItem, soldOutItem, nonVegetarianItem));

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
        when(dishMapper.selectById(1L)).thenReturn(declaredDish);
        when(dishMapper.selectById(2L)).thenReturn(unknownDish);
        when(dishMapper.selectById(3L)).thenReturn(offShelfDish);
        when(dishMapper.selectById(4L)).thenReturn(soldOutDish);
        when(dishMapper.selectById(5L)).thenReturn(nonVegetarianDish);

        var safeOnly = service.getTodayMenu(1L, "vegetarian", "peanuts", false);
        var includingUnknown = service.getTodayMenu(1L, "vegetarian", "peanuts", true);

        assertEquals(List.of("Vegetarian bowl"), safeOnly.getItems().stream().map(i -> i.getDishName()).toList());
        assertFalse(safeOnly.getItems().stream().anyMatch(i -> i.getDishName().equals("Non-vegetarian bowl")));
        assertEquals(2, includingUnknown.getItems().size());
        assertFalse(includingUnknown.getItems().stream()
                .anyMatch(i -> i.getDishName().equals("Unavailable bowl") || i.getDishName().equals("Sold out bowl")));
        assertFalse(includingUnknown.getItems().get(1).getAllergenInfoProvided());
        assertTrue(includingUnknown.getItems().get(0).getAllergenInfoProvided());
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
}
