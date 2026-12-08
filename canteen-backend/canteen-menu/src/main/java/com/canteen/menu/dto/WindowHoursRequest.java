package com.canteen.menu.dto;

import lombok.Data;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

@Data
public class WindowHoursRequest {

    private List<Period> weeklyPeriods;
    private Boolean paused;
    private LocalDateTime resumeAt;
    private String pauseReason;

    @Data
    public static class Period {
        private Integer dayOfWeek;
        private LocalTime openTime;
        private LocalTime closeTime;
    }
}
