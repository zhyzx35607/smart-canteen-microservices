package com.canteen.menu.dto;

import lombok.Data;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

@Data
public class DailyMenuVO {

    private Long id;
    private Long merchantId;
    private String merchantName;
    private LocalDate bizDate;
    private LocalTime sellStart;
    private LocalTime sellEnd;
    private List<MenuItemVO> items;

    @Data
    public static class MenuItemVO {
        private Long dishId;
        private String dishName;
        private Integer priceCents;
        private Integer stockInit;
        private Integer stockLeft;
        private Boolean soldOut;
        private Boolean available;
        private LocalTime availabilityFrom;
        private LocalTime availabilityUntil;
        private String ingredients;
        private String allergens;
        private String dietaryTags;
        private Boolean allergenInfoProvided;
        private Integer caloriesKcal;
        private Integer proteinGrams;
        private Integer carbsGrams;
        private Integer fatGrams;
        private Integer fiberGrams;
        private Integer sodiumMg;
        private Integer sugarGrams;
    }
}
