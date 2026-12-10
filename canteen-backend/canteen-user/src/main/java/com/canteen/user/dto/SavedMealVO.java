package com.canteen.user.dto;

import lombok.Data;

import java.time.LocalTime;
import java.util.List;

@Data
public class SavedMealVO {

    private Long id;
    private String name;
    private Long merchantId;
    private String merchantName;
    private List<Item> items;

    @Data
    public static class Item {
        private Long dishId;
        private String dishName;
        private Integer quantity;
        private Integer savedPriceCents;
        private Integer currentPriceCents;
        private boolean priceChanged;
        private String status;
        private Integer stockLeft;
        private boolean available;
        private String reason;
        private LocalTime availabilityFrom;
        private LocalTime availabilityUntil;
    }
}
