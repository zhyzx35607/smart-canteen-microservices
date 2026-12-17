package com.canteen.menu.controller;

import com.canteen.common.exception.GlobalExceptionHandler;
import com.canteen.menu.dto.DailyMenuVO;
import com.canteen.menu.service.DailyMenuService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(value = DailyMenuController.class, properties = {
        "spring.cloud.nacos.config.enabled=false",
        "spring.cloud.nacos.discovery.enabled=false",
        "spring.cloud.bootstrap.enabled=false"
})
@ContextConfiguration(classes = DailyMenuControllerTest.TestApplication.class)
class DailyMenuControllerTest {

    @SpringBootConfiguration
    @EnableAutoConfiguration
    @Import({DailyMenuController.class, GlobalExceptionHandler.class})
    static class TestApplication {
    }

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private DailyMenuService dailyMenuService;

    @Test
    void todayMenuEndpointBindsMenuFiltersAndReturnsDisclosureFields() throws Exception {
        DailyMenuVO menu = new DailyMenuVO();
        DailyMenuVO.MenuItemVO item = new DailyMenuVO.MenuItemVO();
        item.setDishId(91L);
        item.setDishName("Rice bowl");
        item.setAllergens("peanuts");
        item.setAllergenInfoProvided(true);
        menu.setItems(List.of(item));
<<<<<<< HEAD
        when(dailyMenuService.getTodayMenu(12L, "vegetarian", "peanuts", true, 950)).thenReturn(menu);
=======
        when(dailyMenuService.getTodayMenu(12L, "vegetarian", "peanuts", true, 3500)).thenReturn(menu);
>>>>>>> origin/ai/auto-20280214-canteen-price-filter

        mockMvc.perform(get("/daily")
                        .param("merchantId", "12")
                        .param("dietaryTags", "vegetarian")
                        .param("excludedAllergens", "peanuts")
                        .param("includeUnknownAllergens", "true")
<<<<<<< HEAD
                        .param("maxPriceCents", "950"))
=======
                        .param("maxPriceCents", "3500"))
>>>>>>> origin/ai/auto-20280214-canteen-price-filter
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.items[0].dishId").value(91))
                .andExpect(jsonPath("$.data.items[0].allergens").value("peanuts"))
                .andExpect(jsonPath("$.data.items[0].allergenInfoProvided").value(true));

<<<<<<< HEAD
        verify(dailyMenuService).getTodayMenu(12L, "vegetarian", "peanuts", true, 950);
=======
        verify(dailyMenuService).getTodayMenu(12L, "vegetarian", "peanuts", true, 3500);
    }

    @Test
    void todayMenuEndpointDefaultsMaxPriceToNull() throws Exception {
        mockMvc.perform(get("/daily").param("merchantId", "12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0));

        verify(dailyMenuService).getTodayMenu(12L, null, null, false, null);
    }

    @Test
    void todayMenuEndpointRejectsNegativeMaxPrice() throws Exception {
        mockMvc.perform(get("/daily")
                        .param("merchantId", "12")
                        .param("maxPriceCents", "-1"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(-1));

        verifyNoInteractions(dailyMenuService);
>>>>>>> origin/ai/auto-20280214-canteen-price-filter
    }
}
