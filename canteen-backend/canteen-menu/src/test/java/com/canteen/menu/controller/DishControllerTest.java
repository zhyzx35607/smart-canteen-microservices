package com.canteen.menu.controller;

import com.canteen.common.exception.GlobalExceptionHandler;
import com.canteen.menu.config.ClockConfig;
import com.canteen.menu.dto.DishCreateRequest;
import com.canteen.menu.dto.DishVO;
import com.canteen.menu.service.DishService;
import com.canteen.menu.service.InventoryService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(value = DishController.class, properties = {
        "spring.cloud.nacos.config.enabled=false",
        "spring.cloud.nacos.discovery.enabled=false",
        "spring.cloud.bootstrap.enabled=false"
})
@org.springframework.test.context.ContextConfiguration(classes = DishControllerTest.TestApplication.class)
class DishControllerTest {

    @SpringBootConfiguration
    @EnableAutoConfiguration
    @Import({DishController.class, GlobalExceptionHandler.class, ClockConfig.class})
    static class TestApplication {
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockBean
    private DishService dishService;

    @MockBean
    private InventoryService inventoryService;

    @Test
    @DisplayName("POST /dishes - 新增菜品")
    void testCreateDish() throws Exception {
        DishVO vo = new DishVO();
        vo.setId(1L);
        vo.setName("宫保鸡丁");
        vo.setPriceCents(1200);
        when(dishService.createDish(any(DishCreateRequest.class))).thenReturn(vo);

        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(1L);
        req.setName("宫保鸡丁");
        req.setPriceCents(1200);

        mockMvc.perform(post("/dishes")
                        .header("X-User-Role", "admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("宫保鸡丁"));
    }

    @Test
    @DisplayName("dish API returns ingredients, allergens, and nutrition")
    void createDishReturnsDietaryInformation() throws Exception {
        DishVO vo = new DishVO();
        vo.setId(2L);
        vo.setName("Peanut noodles");
        vo.setIngredients("noodles, peanuts");
        vo.setAllergens("peanuts, wheat");
        vo.setDietaryTags("vegetarian");
        vo.setSpiceLevel(3);
        vo.setAllergenInfoProvided(true);
        vo.setCaloriesKcal(new BigDecimal("520.5"));
        vo.setProteinGrams(new BigDecimal("18.5"));
        vo.setCarbsGrams(new BigDecimal("64.5"));
        when(dishService.createDish(any(DishCreateRequest.class))).thenReturn(vo);

        mockMvc.perform(post("/dishes")
                        .header("X-User-Role", "admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchantId":1,"name":"Peanut noodles","priceCents":900,
                                 "ingredients":"noodles, peanuts","allergens":"peanuts, wheat",
                                 "dietaryTags":"vegetarian","allergenInfoProvided":true,"caloriesKcal":520.5,
                                 "proteinGrams":18.5,"carbsGrams":64.5,"spiceLevel":3}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ingredients").value("noodles, peanuts"))
                .andExpect(jsonPath("$.data.allergens").value("peanuts, wheat"))
                .andExpect(jsonPath("$.data.allergenInfoProvided").value(true))
                .andExpect(jsonPath("$.data.spiceLevel").value(3))
                .andExpect(jsonPath("$.data.caloriesKcal").value(520.5))
                .andExpect(jsonPath("$.data.carbsGrams").value(64.5));
    }

    @Test
    void createDishRejectsSpiceLevelOutsideSupportedRange() throws Exception {
        mockMvc.perform(post("/dishes")
                        .header("X-User-Role", "admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchantId":1,"name":"辣子鸡","priceCents":1200,"spiceLevel":4}
                                """))
                .andExpect(status().isBadRequest());

        verify(dishService, never()).createDish(any(DishCreateRequest.class));
    }

    @Test
    @DisplayName("更新菜品时保留营养字段省略与显式清空的区别")
    void updateDishForwardsOmittedAndExplicitNullNutrition() throws Exception {
        when(dishService.updateDish(eq(9L), any(DishCreateRequest.class))).thenReturn(new DishVO());

        mockMvc.perform(put("/dishes/9")
                        .header("X-User-Role", "admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchantId":1,"name":"鸡肉糙米","priceCents":1200}
                                """))
                .andExpect(status().isOk());
        mockMvc.perform(put("/dishes/9")
                        .header("X-User-Role", "admin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchantId":1,"name":"鸡肉糙米","priceCents":1200,"caloriesKcal":null}
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<DishCreateRequest> requests = ArgumentCaptor.forClass(DishCreateRequest.class);
        verify(dishService, org.mockito.Mockito.times(2)).updateDish(eq(9L), requests.capture());
        List<DishCreateRequest> values = requests.getAllValues();
        assertFalse(values.get(0).wasNutritionFieldSupplied("caloriesKcal"));
        assertTrue(values.get(1).wasNutritionFieldSupplied("caloriesKcal"));
        assertNull(values.get(1).getCaloriesKcal());
    }

    @Test
    @DisplayName("创建菜品拒绝未认证用户和其他档口商家")
    void createDishRejectsUnauthenticatedAndMismatchedMerchant() throws Exception {
        DishCreateRequest req = new DishCreateRequest();
        req.setMerchantId(2L);
        req.setName("测试菜品");
        req.setPriceCents(800);
        String body = objectMapper.writeValueAsString(req);

        mockMvc.perform(post("/dishes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));

        mockMvc.perform(post("/dishes")
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));

        verify(dishService, never()).createDish(any(DishCreateRequest.class));
    }

    @Test
    @DisplayName("商家不能更新其他档口的菜品")
    void updateDishRejectsAnotherMerchantsDish() throws Exception {
        when(inventoryService.belongsToMerchant(9L, 1L)).thenReturn(false);

        mockMvc.perform(put("/dishes/9")
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchantId":1,"name":"测试菜品","priceCents":800}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));

        verify(dishService, never()).updateDish(any(Long.class), any(DishCreateRequest.class));
        verify(inventoryService).belongsToMerchant(9L, 1L);
    }

    @Test
    @DisplayName("分析端点拒绝访问其他档口")
    void analysisRejectsOtherMerchant() throws Exception {
        mockMvc.perform(get("/dishes/analysis/2").header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "1"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));
    }

    @Test
    @DisplayName("PUT /dishes/{id}/on-shelf - 上下架切换")
    void testToggleShelf() throws Exception {
        mockMvc.perform(put("/dishes/1/on-shelf").header("X-User-Role", "admin"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0));
    }
}
