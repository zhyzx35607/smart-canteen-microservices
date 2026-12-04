package com.canteen.menu.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class DishCreateRequest {

    @NotNull(message = "商户ID不能为空")
    private Long merchantId;

    @NotBlank(message = "菜品名不能为空")
    private String name;

    @NotNull(message = "价格不能为空")
    @Positive(message = "价格必须为正数")
    private Integer priceCents;

    private String imageUrl;

    private Integer threshold = 5;

    @jakarta.validation.constraints.Min(1)
    @jakarta.validation.constraints.Max(3600)
    private Integer averagePrepSeconds = 120;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(4000)
    private Integer caloriesKcal;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(400)
    private Integer proteinGrams;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(400)
    private Integer carbsGrams;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(400)
    private Integer fatGrams;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(200)
    private Integer fiberGrams;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(100000)
    private Integer sodiumMg;

    @jakarta.validation.constraints.Min(0)
    @jakarta.validation.constraints.Max(400)
    private Integer sugarGrams;

    @Size(max = 2000)
    private String ingredients;

    @Size(max = 500)
    private String allergens;

    @Size(max = 300)
    private String dietaryTags;

    /** A true value with an empty allergens string means the merchant declared no listed allergens. */
    private Boolean allergenInfoProvided;
}
