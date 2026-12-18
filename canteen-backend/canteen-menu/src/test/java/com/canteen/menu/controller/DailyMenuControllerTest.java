package com.canteen.menu.controller;

import com.canteen.common.exception.GlobalExceptionHandler;
import com.canteen.menu.dto.DailyMenuVO;
import com.canteen.menu.dto.WindowHoursVO;
import com.canteen.menu.service.DailyMenuService;
import com.canteen.menu.service.WindowHoursService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDateTime;
import java.util.List;

import static org.mockito.Mockito.verify;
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

    @MockBean
    private WindowHoursService windowHoursService;

    @Test
    void todayMenuEndpointBindsAllergenFiltersAndReturnsDisclosureFields() throws Exception {
        DailyMenuVO menu = new DailyMenuVO();
        menu.setMerchantId(12L);
        DailyMenuVO.MenuItemVO item = new DailyMenuVO.MenuItemVO();
        item.setDishId(91L);
        item.setDishName("Rice bowl");
        item.setAllergens("peanuts");
        item.setAllergenInfoProvided(true);
        menu.setItems(List.of(item));
        WindowHoursVO hours = new WindowHoursVO();
        hours.setStatus("OPEN");
        hours.setAcceptingOrders(true);
        when(windowHoursService.getStatus(12L)).thenReturn(hours);
        when(dailyMenuService.getTodayMenu(12L, "vegetarian", "peanuts", true)).thenReturn(menu);

        mockMvc.perform(get("/daily")
                        .param("merchantId", "12")
                        .param("dietaryTags", "vegetarian")
                        .param("excludedAllergens", "peanuts")
                        .param("includeUnknownAllergens", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.items[0].dishId").value(91))
                .andExpect(jsonPath("$.data.items[0].allergens").value("peanuts"))
                .andExpect(jsonPath("$.data.items[0].allergenInfoProvided").value(true))
                .andExpect(jsonPath("$.data.orderabilityStatus").value("OPEN"))
                .andExpect(jsonPath("$.data.acceptingOrders").value(true))
                .andExpect(jsonPath("$.data.orderabilityMessage").value("当前可以下单"))
                .andExpect(jsonPath("$.data.nextMealAt").doesNotExist());

        verify(dailyMenuService).getTodayMenu(12L, "vegetarian", "peanuts", true);
        verify(windowHoursService).getStatus(12L);
    }

    @Test
    void menuDetailIncludesClosedWindowExplanationAndNextMealTime() throws Exception {
        DailyMenuVO menu = new DailyMenuVO();
        menu.setMerchantId(12L);
        menu.setItems(List.of());
        WindowHoursVO hours = new WindowHoursVO();
        hours.setStatus("CLOSED");
        hours.setAcceptingOrders(false);
        hours.setNextOpenAt(LocalDateTime.parse("2026-12-18T17:00:00"));
        when(windowHoursService.getStatus(12L)).thenReturn(hours);
        when(dailyMenuService.getMenuDetail(91L)).thenReturn(menu);

        mockMvc.perform(get("/daily/91"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.orderabilityStatus").value("CLOSED"))
                .andExpect(jsonPath("$.data.acceptingOrders").value(false))
                .andExpect(jsonPath("$.data.orderabilityMessage").value("当前不在营业时段"))
                .andExpect(jsonPath("$.data.nextMealAt").value("2026-12-18T17:00:00"));
    }

    @Test
    void unconfiguredHoursExplainThatMealTimeIsUnknown() throws Exception {
        DailyMenuVO menu = new DailyMenuVO();
        menu.setMerchantId(12L);
        menu.setItems(List.of());
        WindowHoursVO hours = new WindowHoursVO();
        hours.setStatus("UNCONFIGURED");
        hours.setAcceptingOrders(false);
        when(windowHoursService.getStatus(12L)).thenReturn(hours);
        when(dailyMenuService.getMenuDetail(91L)).thenReturn(menu);

        mockMvc.perform(get("/daily/91"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.orderabilityStatus").value("UNCONFIGURED"))
                .andExpect(jsonPath("$.data.acceptingOrders").value(false))
                .andExpect(jsonPath("$.data.orderabilityMessage")
                        .value("营业时段尚未配置，暂无法确认开餐时间"))
                .andExpect(jsonPath("$.data.nextMealAt").doesNotExist());
    }

    @Test
    void pausedHoursWithoutNextOpenTimeDoNotInventMealTime() throws Exception {
        DailyMenuVO menu = new DailyMenuVO();
        menu.setMerchantId(12L);
        menu.setItems(List.of());
        WindowHoursVO hours = new WindowHoursVO();
        hours.setStatus("PAUSED");
        hours.setAcceptingOrders(false);
        when(windowHoursService.getStatus(12L)).thenReturn(hours);
        when(dailyMenuService.getMenuDetail(91L)).thenReturn(menu);

        mockMvc.perform(get("/daily/91"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.orderabilityStatus").value("PAUSED"))
                .andExpect(jsonPath("$.data.orderabilityMessage").value("商家暂时停止接单"))
                .andExpect(jsonPath("$.data.nextMealAt").doesNotExist());
    }
}
