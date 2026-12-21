package com.canteen.menu.controller;

import com.canteen.common.exception.GlobalExceptionHandler;
import com.canteen.menu.dto.DailyAvailabilityVO;
import com.canteen.menu.service.DailyMenuService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

import static org.mockito.Mockito.never;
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
@org.springframework.test.context.ContextConfiguration(classes = DailyMenuAvailabilityControllerTest.TestApplication.class)
class DailyMenuAvailabilityControllerTest {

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
    void availabilityEndpointBindsCounterDateAndTimeRangeAndReturnsItemFields() throws Exception {
        long merchantId = 12L;
        LocalDate date = LocalDate.of(2026, 12, 15);
        LocalTime from = LocalTime.of(10, 0);
        LocalTime until = LocalTime.of(11, 0);
        LocalDateTime updatedAt = LocalDateTime.of(2026, 12, 15, 9, 45);
        when(dailyMenuService.getAvailability(merchantId, date, from, until, null)).thenReturn(
                new DailyAvailabilityVO(merchantId, "East counter", date, from, until,
                        List.of(new DailyAvailabilityVO.Item(91L, "Rice bowl", 1200, 8,
                                "AVAILABLE", true, updatedAt))));

        mockMvc.perform(get("/daily/availability")
                        .param("merchantId", "12")
                        .param("date", "2026-12-15")
                        .param("from", "10:00")
                        .param("until", "11:00"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.merchantId").value(12))
                .andExpect(jsonPath("$.data.date").value("2026-12-15"))
                .andExpect(jsonPath("$.data.from").value("10:00:00"))
                .andExpect(jsonPath("$.data.until").value("11:00:00"))
                .andExpect(jsonPath("$.data.items[0].dishId").value(91))
                .andExpect(jsonPath("$.data.items[0].name").value("Rice bowl"))
                .andExpect(jsonPath("$.data.items[0].priceCents").value(1200))
                .andExpect(jsonPath("$.data.items[0].stockLeft").value(8))
                .andExpect(jsonPath("$.data.items[0].status").value("AVAILABLE"))
                .andExpect(jsonPath("$.data.items[0].available").value(true))
                .andExpect(jsonPath("$.data.items[0].updatedAt").value("2026-12-15T09:45:00"));

        verify(dailyMenuService).getAvailability(merchantId, date, from, until, null);
    }

    @Test
    void availabilityEndpointBindsOptionalPriceCeilingInCents() throws Exception {
        long merchantId = 12L;
        LocalDate date = LocalDate.of(2026, 12, 15);
        LocalTime from = LocalTime.of(10, 0);
        LocalTime until = LocalTime.of(11, 0);
        when(dailyMenuService.getAvailability(merchantId, date, from, until, 1200)).thenReturn(
                new DailyAvailabilityVO(merchantId, "East counter", date, from, until, List.of()));

        mockMvc.perform(get("/daily/availability")
                        .param("merchantId", "12")
                        .param("date", "2026-12-15")
                        .param("from", "10:00")
                        .param("until", "11:00")
                        .param("maxPriceCents", "1200"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.items").isEmpty());

        verify(dailyMenuService).getAvailability(merchantId, date, from, until, 1200);
    }

    @Test
    void availabilityEndpointRejectsReversedTimeRangeBeforeCallingService() throws Exception {
        mockMvc.perform(get("/daily/availability")
                        .param("merchantId", "12")
                        .param("date", "2026-12-15")
                        .param("from", "11:00")
                        .param("until", "10:00"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(-1));

        verify(dailyMenuService, never()).getAvailability(
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any());
    }

    @Test
    void availabilityEndpointRejectsInvalidDateWithHelpfulMessageBeforeCallingService() throws Exception {
        mockMvc.perform(get("/daily/availability")
                        .param("merchantId", "12")
                        .param("date", "not-a-date")
                        .param("from", "10:00")
                        .param("until", "11:00"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.message").value("菜单日期格式无效，请使用 YYYY-MM-DD"));

        verify(dailyMenuService, never()).getAvailability(
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any());
    }
}
