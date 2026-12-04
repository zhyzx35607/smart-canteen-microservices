package com.canteen.menu.dto;

import lombok.Data;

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

    private Integer caloriesKcal;
    private Integer proteinGrams;
    private Integer carbsGrams;
    private Integer fatGrams;
    private Integer fiberGrams;
    private Integer sodiumMg;
    private Integer sugarGrams;
    private String ingredients;
    private String allergens;
    private String dietaryTags;
    private Boolean allergenInfoProvided;
    private LocalDateTime createdAt;
}
