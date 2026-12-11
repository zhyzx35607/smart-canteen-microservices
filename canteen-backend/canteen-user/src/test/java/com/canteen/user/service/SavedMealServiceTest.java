package com.canteen.user.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.canteen.common.result.Result;
import com.canteen.user.dto.SavedMealVO;
import com.canteen.user.entity.SavedMeal;
import com.canteen.user.entity.SavedMealItem;
import com.canteen.user.feign.MenuDailyMenuClient;
import com.canteen.user.feign.MenuDishClient;
import com.canteen.user.feign.MenuMerchantClient;
import com.canteen.user.mapper.SavedMealItemMapper;
import com.canteen.user.mapper.SavedMealMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SavedMealServiceTest {

    @BeforeAll
    static void initializeSavedMealLambdaMetadata() {
        var assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "test");
        TableInfoHelper.initTableInfo(assistant, SavedMeal.class);
        TableInfoHelper.initTableInfo(assistant, SavedMealItem.class);
    }

    @Mock private SavedMealMapper savedMealMapper;
    @Mock private SavedMealItemMapper savedMealItemMapper;
    @Mock private MenuDailyMenuClient menuDailyMenuClient;
    @Mock private MenuDishClient menuDishClient;
    @Mock private MenuMerchantClient menuMerchantClient;
    @InjectMocks private SavedMealService service;

    @Test
    void reportsItemUnavailableWhenCurrentStockCannotFillSavedQuantity() {
        SavedMeal meal = new SavedMeal();
        meal.setId(8L);
        meal.setUserId(42L);
        meal.setMerchantId(3L);
        meal.setName("午餐");
        when(savedMealMapper.selectOne(any())).thenReturn(meal);

        SavedMealItem savedItem = new SavedMealItem();
        savedItem.setSavedMealId(8L);
        savedItem.setDishId(7L);
        savedItem.setDishNameSnapshot("鸡腿饭");
        savedItem.setQuantity(2);
        savedItem.setSavedPriceCents(1500);
        when(savedMealItemMapper.selectList(any())).thenReturn(List.of(savedItem));

        MenuDailyMenuClient.MenuItemInfo menuItem = new MenuDailyMenuClient.MenuItemInfo();
        menuItem.setDishId(7L);
        menuItem.setStockLeft(1);
        menuItem.setAvailable(true);
        MenuDailyMenuClient.DailyMenuInfo menu = new MenuDailyMenuClient.DailyMenuInfo();
        menu.setMerchantName("一号窗口");
        menu.setItems(List.of(menuItem));
        when(menuDailyMenuClient.getTodayMenu(3L)).thenReturn(Result.success(menu));

        MenuMerchantClient.WindowHoursStatus window = new MenuMerchantClient.WindowHoursStatus();
        window.setAcceptingOrders(true);
        when(menuMerchantClient.getWindowHours(3L)).thenReturn(Result.success(window));
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setPriceCents(1500);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        SavedMealVO.Item view = service.get(42L, 8L).getItems().get(0);

        assertThat(view.isAvailable()).isFalse();
        assertThat(view.getStatus()).isEqualTo("INSUFFICIENT_STOCK");
        assertThat(view.getReason()).contains("现余 1 份", "需要 2 份");
    }
}
