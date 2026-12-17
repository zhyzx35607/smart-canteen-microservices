package com.canteen.menu.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.DishCreateRequest;
import com.canteen.menu.dto.DishVO;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.MerchantMapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.mockito.ArgumentCaptor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class DishServiceTest {

    @InjectMocks
    private DishService dishService;

    @Mock
    private DishMapper dishMapper;

    @Mock
    private MerchantMapper merchantMapper;

    @Test
    void merchantOwnershipRequiresMatchingDishAndMerchant() {
        var dish = new com.canteen.menu.entity.Dish();
        dish.setId(10L);
        dish.setMerchantId(3L);
        when(dishMapper.selectById(10L)).thenReturn(dish);
        assertTrue(dishService.belongsToMerchant(10L, 3L));
        assertFalse(dishService.belongsToMerchant(10L, 4L));
        assertFalse(dishService.belongsToMerchant(99L, 3L));
        assertFalse(dishService.belongsToMerchant(10L, null));
    }

    @Test
    @DisplayName("创建菜品成功")
    void testCreateDishSuccess() {
        Merchant merchant = new Merchant();
        merchant.setId(1L);
        merchant.setName("食堂1号");
        when(merchantMapper.selectById(1L)).thenReturn(merchant);
        when(dishMapper.insert(any(Dish.class))).thenReturn(1);

        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(1L);
        req.setName("宫保鸡丁");
        req.setPriceCents(1200);
        req.setThreshold(5);

        DishVO vo = dishService.createDish(req);

        assertNotNull(vo);
        verify(dishMapper).insert(any(Dish.class));
    }

    @Test
    void createDishPersistsDietaryInformationAndReturnsIt() {
        Merchant merchant = new Merchant();
        merchant.setId(1L);
        when(merchantMapper.selectById(1L)).thenReturn(merchant);
        when(dishMapper.insert(any(Dish.class))).thenAnswer(invocation -> {
            Dish dish = invocation.getArgument(0);
            dish.setId(2L);
            return 1;
        });

        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(1L);
        req.setName("Peanut noodles");
        req.setPriceCents(900);
        req.setIngredients("noodles, peanuts");
        req.setAllergens("peanuts, wheat");
        req.setDietaryTags("vegetarian");
        req.setAllergenInfoProvided(true);
        req.setSpiceLevel(2);
        req.setCaloriesKcal(new BigDecimal("520"));
        req.setProteinGrams(new BigDecimal("18"));
        req.setCarbsGrams(new BigDecimal("64"));

        DishVO vo = dishService.createDish(req);

        ArgumentCaptor<Dish> saved = ArgumentCaptor.forClass(Dish.class);
        verify(dishMapper).insert(saved.capture());
        assertEquals("peanuts, wheat", saved.getValue().getAllergens());
        assertTrue(saved.getValue().getAllergenInfoProvided());
        assertTrue(vo.getAllergenInfoProvided());
        assertEquals("noodles, peanuts", vo.getIngredients());
        assertEquals(2, saved.getValue().getSpiceLevel());
        assertEquals(2, vo.getSpiceLevel());
        assertEquals(new BigDecimal("520"), vo.getCaloriesKcal());
        assertEquals(new BigDecimal("64"), vo.getCarbsGrams());
    }

    @Test
    void updateDishPreservesOmittedOptionalFieldsAndClearsExplicitNull() throws Exception {
        Dish dish = new Dish();
        dish.setId(9L);
        dish.setName("鸡肉糙米");
        dish.setPriceCents(1200);
        dish.setSpiceLevel(1);
        dish.setCaloriesKcal(new BigDecimal("420.5"));
        dish.setProteinGrams(new BigDecimal("32.5"));
        when(dishMapper.selectById(9L)).thenReturn(dish);

        ObjectMapper json = new ObjectMapper();
        DishCreateRequest partialUpdate = json.readValue("""
                {"merchantId":1,"name":"鸡肉糙米","priceCents":1200,"proteinGrams":31.5}
                """, DishCreateRequest.class);
        DishVO retained = dishService.updateDish(9L, partialUpdate);
        assertEquals(new BigDecimal("420.5"), retained.getCaloriesKcal());
        assertEquals(new BigDecimal("31.5"), retained.getProteinGrams());
        assertEquals(1, retained.getSpiceLevel());

        DishCreateRequest clearCalories = json.readValue("""
                {"merchantId":1,"name":"鸡肉糙米","priceCents":1200,"caloriesKcal":null,"spiceLevel":null}
                """, DishCreateRequest.class);
        DishVO cleared = dishService.updateDish(9L, clearCalories);
        assertNull(cleared.getCaloriesKcal());
        assertNull(cleared.getSpiceLevel());
        assertEquals(new BigDecimal("31.5"), cleared.getProteinGrams());
        verify(dishMapper, times(2)).updateById(dish);
    }

    @Test
    void createDishKeepsExplicitlyUnknownAllergenState() {
        Merchant merchant = new Merchant();
        merchant.setId(1L);
        when(merchantMapper.selectById(1L)).thenReturn(merchant);
        when(dishMapper.insert(any(Dish.class))).thenAnswer(invocation -> {
            Dish dish = invocation.getArgument(0);
            dish.setId(3L);
            return 1;
        });

        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(1L);
        req.setName("Daily soup");
        req.setPriceCents(650);
        req.setAllergenInfoProvided(false);
        req.setDietaryTags("vegetarian");

        DishVO vo = dishService.createDish(req);

        assertFalse(vo.getAllergenInfoProvided());
        assertEquals("vegetarian", vo.getDietaryTags());
    }

    @Test
    void nonEmptyAllergenDeclarationIsNeverMarkedUnknown() {
        Merchant merchant = new Merchant();
        merchant.setId(1L);
        when(merchantMapper.selectById(1L)).thenReturn(merchant);
        when(dishMapper.insert(any(Dish.class))).thenAnswer(invocation -> {
            Dish dish = invocation.getArgument(0);
            dish.setId(4L);
            return 1;
        });

        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(1L);
        req.setName("Peanut noodles");
        req.setPriceCents(900);
        req.setAllergens("peanuts");

        DishVO vo = dishService.createDish(req);

        assertTrue(vo.getAllergenInfoProvided());
    }

    @Test
    @DisplayName("创建菜品失败: 商户不存在")
    void testCreateDishMerchantNotFound() {
        when(merchantMapper.selectById(999L)).thenReturn(null);

        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(999L);
        req.setName("宫保鸡丁");
        req.setPriceCents(1200);

        BusinessException ex = assertThrows(BusinessException.class,
                () -> dishService.createDish(req));
        assertEquals(ResultCode.MENU_MERCHANT_NOT_FOUND.getCode(), ex.getCode());
    }

    @Test
    @DisplayName("上下架切换: 上架 -> 下架")
    void testToggleShelfOnToOff() {
        Dish dish = new Dish();
        dish.setId(1L);
        dish.setOnShelf(1);
        when(dishMapper.selectById(1L)).thenReturn(dish);
        when(dishMapper.updateById(any(Dish.class))).thenReturn(1);

        dishService.toggleShelf(1L);

        assertEquals(0, dish.getOnShelf());
        verify(dishMapper).updateById(dish);
    }

    @Test
    @DisplayName("上下架切换: 下架 -> 上架")
    void testToggleShelfOffToOn() {
        Dish dish = new Dish();
        dish.setId(1L);
        dish.setOnShelf(0);
        when(dishMapper.selectById(1L)).thenReturn(dish);
        when(dishMapper.updateById(any(Dish.class))).thenReturn(1);

        dishService.toggleShelf(1L);

        assertEquals(1, dish.getOnShelf());
    }

    @Test
    @DisplayName("查询菜品失败: 菜品不存在")
    void testGetDishNotFound() {
        when(dishMapper.selectById(999L)).thenReturn(null);

        BusinessException ex = assertThrows(BusinessException.class,
                () -> dishService.getDish(999L));
        assertEquals(ResultCode.MENU_DISH_NOT_FOUND.getCode(), ex.getCode());
    }

    @Test
    @DisplayName("列表查询: 按 onShelf=1 过滤仅上架菜品")
    void testListDishesFilterByOnShelf() {
        @SuppressWarnings("unchecked")
        Page<Dish> emptyPage = mock(Page.class);
        when(dishMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(emptyPage);
        when(emptyPage.getRecords()).thenReturn(java.util.List.of());
        when(emptyPage.getCurrent()).thenReturn(1L);
        when(emptyPage.getSize()).thenReturn(20L);
        when(emptyPage.getTotal()).thenReturn(0L);

        Page<DishVO> result = dishService.listDishes(null, 1, 1, 20);
        assertNotNull(result);
        verify(dishMapper).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("列表查询: 不传 onShelf 时不过滤（管理员视图）")
    void testListDishesNoOnShelfFilter() {
        @SuppressWarnings("unchecked")
        Page<Dish> emptyPage = mock(Page.class);
        when(dishMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(emptyPage);
        when(emptyPage.getRecords()).thenReturn(java.util.List.of());
        when(emptyPage.getCurrent()).thenReturn(1L);
        when(emptyPage.getSize()).thenReturn(20L);
        when(emptyPage.getTotal()).thenReturn(0L);

        Page<DishVO> result = dishService.listDishes(null, null, 1, 20);
        assertNotNull(result);
        verify(dishMapper).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }
}
