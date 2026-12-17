package com.canteen.menu.dto;

import lombok.Data;

import java.math.BigDecimal;

import java.time.LocalDateTime;

@Data
public class DishVO {

    private Long id;
    private Long merchantId;
    private String name;
    private Integer priceCents;
    private String imageUrl;
    private Integer onShelf;
    private Integer threshold;
    private Integer averagePrepSeconds;

    private BigDecimal caloriesKcal;
    private BigDecimal proteinGrams;
    private BigDecimal carbsGrams;
    private BigDecimal fatGrams;
    private BigDecimal fiberGrams;
    private BigDecimal sodiumMg;
    private BigDecimal sugarGrams;
    private String ingredients;
    private String allergens;
    private String dietaryTags;
    private Integer spiceLevel;
    private Boolean allergenInfoProvided;
    private LocalDateTime createdAt;
}
