package com.canteen.menu.controller;

import com.canteen.common.exception.GlobalExceptionHandler;
import com.canteen.menu.dto.WindowHoursRequest;
import com.canteen.menu.dto.WindowHoursVO;
import com.canteen.menu.service.WindowHoursService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(value = WindowHoursController.class, properties = {
        "spring.cloud.nacos.config.enabled=false",
        "spring.cloud.nacos.discovery.enabled=false",
        "spring.cloud.bootstrap.enabled=false"
})
@ContextConfiguration(classes = WindowHoursControllerTest.TestApplication.class)
class WindowHoursControllerTest {

    @SpringBootConfiguration
    @EnableAutoConfiguration
    @Import({WindowHoursController.class, GlobalExceptionHandler.class})
    static class TestApplication {
    }

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private WindowHoursService windowHoursService;

    @Test
    void getMerchantWindowHoursReturnsCurrentStatusAndScheduleFields() throws Exception {
        WindowHoursVO response = new WindowHoursVO();
        response.setStatus("PAUSED");
        response.setAcceptingOrders(false);
        response.setTodayPeriods(List.of(new WindowHoursVO.Period(
                LocalTime.of(11, 0), LocalTime.of(14, 0))));
        response.setNextOpenAt(LocalDateTime.of(2026, 12, 22, 11, 0));
        response.setResumeAt(LocalDateTime.of(2026, 12, 21, 12, 30));
        response.setPauseReason("设备维护");
        response.setWeeklyPeriods(List.of(new WindowHoursVO.WeeklyPeriod(
                1, LocalTime.of(11, 0), LocalTime.of(14, 0))));
        when(windowHoursService.getStatus(12L)).thenReturn(response);

        mockMvc.perform(get("/merchants/{merchantId}/window-hours", 12L))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.status").value("PAUSED"))
                .andExpect(jsonPath("$.data.acceptingOrders").value(false))
                .andExpect(jsonPath("$.data.todayPeriods[0].startTime").value("11:00:00"))
                .andExpect(jsonPath("$.data.todayPeriods[0].endTime").value("14:00:00"))
                .andExpect(jsonPath("$.data.nextOpenAt").value("2026-12-22T11:00:00"))
                .andExpect(jsonPath("$.data.resumeAt").value("2026-12-21T12:30:00"))
                .andExpect(jsonPath("$.data.pauseReason").value("设备维护"))
                .andExpect(jsonPath("$.data.weeklyPeriods[0].dayOfWeek").value(1))
                .andExpect(jsonPath("$.data.weeklyPeriods[0].openTime").value("11:00:00"))
                .andExpect(jsonPath("$.data.weeklyPeriods[0].closeTime").value("14:00:00"));

        verify(windowHoursService).getStatus(12L);
    }

    @Test
    void updateWindowHoursAllowsMerchantToUpdateOwnSchedule() throws Exception {
        WindowHoursVO response = new WindowHoursVO();
        response.setStatus("CLOSED");
        response.setAcceptingOrders(false);
        when(windowHoursService.save(eq(12L), any(WindowHoursRequest.class))).thenReturn(response);

        mockMvc.perform(put("/merchants/{merchantId}/window-hours", 12L)
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "12")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "weeklyPeriods": [
                                    {"dayOfWeek": 1, "openTime": "11:00:00", "closeTime": "14:00:00"}
                                  ],
                                  "paused": false
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.status").value("CLOSED"))
                .andExpect(jsonPath("$.data.acceptingOrders").value(false));

        verify(windowHoursService).save(eq(12L), any(WindowHoursRequest.class));
    }

    @Test
    void updateWindowHoursAllowsAdminWithoutMerchantHeader() throws Exception {
        WindowHoursVO response = new WindowHoursVO();
        response.setStatus("UNCONFIGURED");
        response.setAcceptingOrders(false);
        when(windowHoursService.save(eq(12L), any(WindowHoursRequest.class))).thenReturn(response);

        mockMvc.perform(put("/merchants/{merchantId}/window-hours", 12L)
                        .header("X-User-Role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"weeklyPeriods\":[],\"paused\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.status").value("UNCONFIGURED"));

        verify(windowHoursService).save(eq(12L), any(WindowHoursRequest.class));
    }

    @Test
    void updateWindowHoursRejectsMerchantUpdatingAnotherMerchant() throws Exception {
        mockMvc.perform(put("/merchants/{merchantId}/window-hours", 12L)
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "99")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"weeklyPeriods\":[],\"paused\":false}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));

        verify(windowHoursService, never()).save(anyLong(), any(WindowHoursRequest.class));
    }
}
