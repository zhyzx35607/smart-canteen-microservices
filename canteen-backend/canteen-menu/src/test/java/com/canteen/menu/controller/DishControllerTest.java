package com.canteen.menu.controller;

import com.canteen.common.result.Result;
import com.canteen.menu.dto.DishCreateRequest;
import com.canteen.menu.dto.DishVO;
import com.canteen.menu.mapper.DailyMenuItemMapper;
import com.canteen.menu.mapper.DailyMenuMapper;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.MerchantMapper;
import com.canteen.menu.mapper.InventoryAdjustmentMapper;
import com.canteen.menu.mapper.StockReservationMapper;
import com.canteen.menu.service.DishService;
import com.canteen.menu.service.InventoryService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(DishController.class)
@org.springframework.test.context.ContextConfiguration(classes = com.canteen.menu.MenuApplication.class)
class DishControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockBean
    private DishService dishService;

    @MockBean
    private InventoryService inventoryService;

    // Prevent MyBatis @MapperScan, RedissonConfig, RedisConfig from failing context load
    @MockBean
    private DishMapper dishMapper;

    @MockBean
    private DailyMenuMapper dailyMenuMapper;

    @MockBean
    private DailyMenuItemMapper dailyMenuItemMapper;

    @MockBean
    private MerchantMapper merchantMapper;

    @MockBean
    private StockReservationMapper stockReservationMapper;

    @MockBean
    private InventoryAdjustmentMapper inventoryAdjustmentMapper;

    @MockBean
    private RedissonClient redissonClient;

    @MockBean
    private RedisConnectionFactory redisConnectionFactory;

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
        vo.setAllergenInfoProvided(true);
        vo.setCaloriesKcal(520);
        vo.setProteinGrams(18);
        vo.setCarbsGrams(64);
        when(dishService.createDish(any(DishCreateRequest.class))).thenReturn(vo);

        mockMvc.perform(post("/dishes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchantId":1,"name":"Peanut noodles","priceCents":900,
                                 "ingredients":"noodles, peanuts","allergens":"peanuts, wheat",
                                 "dietaryTags":"vegetarian","allergenInfoProvided":true,"caloriesKcal":520,
                                 "proteinGrams":18,"carbsGrams":64}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ingredients").value("noodles, peanuts"))
                .andExpect(jsonPath("$.data.allergens").value("peanuts, wheat"))
                .andExpect(jsonPath("$.data.allergenInfoProvided").value(true))
                .andExpect(jsonPath("$.data.caloriesKcal").value(520))
                .andExpect(jsonPath("$.data.carbsGrams").value(64));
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
