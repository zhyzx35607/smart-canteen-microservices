package com.canteen.menu.dto;

import lombok.Data;

import java.math.BigDecimal;

import java.time.LocalDate;
import java.time.LocalDateTime;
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
    private String orderabilityStatus;
    private Boolean acceptingOrders;
    private String orderabilityMessage;
    private LocalDateTime nextMealAt;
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
        private BigDecimal caloriesKcal;
        private BigDecimal proteinGrams;
        private BigDecimal carbsGrams;
        private BigDecimal fatGrams;
        private BigDecimal fiberGrams;
        private BigDecimal sodiumMg;
        private BigDecimal sugarGrams;
    }
}
