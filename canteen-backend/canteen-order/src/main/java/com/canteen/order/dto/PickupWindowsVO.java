package com.canteen.order.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class PickupWindowsVO {

    private LocalDate date;
    private List<Slot> slots;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Slot {
        private String start;
        private String end;
        private String label;
        private String value;
        private int remaining;
        private int capacity;
    }
}
