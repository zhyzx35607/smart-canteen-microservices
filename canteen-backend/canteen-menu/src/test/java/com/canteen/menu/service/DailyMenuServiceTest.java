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
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class DailyMenuServiceTest {

    @InjectMocks
    private DailyMenuService service;

    @Mock
    private DailyMenuMapper menuMapper;

    @Mock
    private DailyMenuItemMapper itemMapper;

    @Mock
    private DishMapper dishMapper;

    @Mock
    private MerchantMapper merchantMapper;

    @Test
    void menuDetailIncludesDishIngredientsAllergensAndNutrition() {
        DailyMenu menu = new DailyMenu();
        menu.setId(4L);
        menu.setMerchantId(1L);
        menu.setBizDate(LocalDate.now());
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
        dish.setCaloriesKcal(520);
        dish.setProteinGrams(18);
        when(dishMapper.selectById(2L)).thenReturn(dish);

        var menuItem = service.getMenuDetail(4L).getItems().get(0);

        assertEquals("noodles, peanuts", menuItem.getIngredients());
        assertEquals("peanuts", menuItem.getAllergens());
        assertEquals(520, menuItem.getCaloriesKcal());
        assertEquals(18, menuItem.getProteinGrams());
    }
}
