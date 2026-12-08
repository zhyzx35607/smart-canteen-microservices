package com.canteen.menu.dto;

import lombok.Data;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

@Data
public class WindowHoursVO {

    private String status;
    private Boolean acceptingOrders;
    private List<Period> todayPeriods;
    private LocalDateTime nextOpenAt;
    private LocalDateTime resumeAt;
    private String pauseReason;
    private List<WeeklyPeriod> weeklyPeriods;

    @Data
    public static class Period {
        private LocalTime startTime;
        private LocalTime endTime;

        public Period(LocalTime startTime, LocalTime endTime) {
            this.startTime = startTime;
            this.endTime = endTime;
        }
    }

    @Data
    public static class WeeklyPeriod {
        private Integer dayOfWeek;
        private LocalTime openTime;
        private LocalTime closeTime;

        public WeeklyPeriod(Integer dayOfWeek, LocalTime openTime, LocalTime closeTime) {
            this.dayOfWeek = dayOfWeek;
            this.openTime = openTime;
            this.closeTime = closeTime;
        }
    }
}
