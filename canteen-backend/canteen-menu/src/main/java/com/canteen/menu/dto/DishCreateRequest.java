package com.canteen.menu.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import com.fasterxml.jackson.annotation.JsonIgnore;
import lombok.Data;

import java.math.BigDecimal;
import java.util.HashSet;
import java.util.Set;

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

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("4000")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal caloriesKcal;

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("400")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal proteinGrams;

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("400")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal carbsGrams;

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("400")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal fatGrams;

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("200")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal fiberGrams;

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("100000")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal sodiumMg;

    @jakarta.validation.constraints.DecimalMin("0")
    @jakarta.validation.constraints.DecimalMax("400")
    @Digits(integer = 6, fraction = 1)
    private BigDecimal sugarGrams;

    @JsonIgnore
    private final Set<String> suppliedNutritionFields = new HashSet<>();

    public boolean wasNutritionFieldSupplied(String field) {
        return suppliedNutritionFields.contains(field);
    }

    public void setCaloriesKcal(BigDecimal value) {
        caloriesKcal = value;
        suppliedNutritionFields.add("caloriesKcal");
    }

    public void setProteinGrams(BigDecimal value) {
        proteinGrams = value;
        suppliedNutritionFields.add("proteinGrams");
    }

    public void setCarbsGrams(BigDecimal value) {
        carbsGrams = value;
        suppliedNutritionFields.add("carbsGrams");
    }

    public void setFatGrams(BigDecimal value) {
        fatGrams = value;
        suppliedNutritionFields.add("fatGrams");
    }

    public void setFiberGrams(BigDecimal value) {
        fiberGrams = value;
        suppliedNutritionFields.add("fiberGrams");
    }

    public void setSodiumMg(BigDecimal value) {
        sodiumMg = value;
        suppliedNutritionFields.add("sodiumMg");
    }

    public void setSugarGrams(BigDecimal value) {
        sugarGrams = value;
        suppliedNutritionFields.add("sugarGrams");
    }

    @Size(max = 2000)
    private String ingredients;

    @Size(max = 500)
    private String allergens;

    @Size(max = 300)
    private String dietaryTags;

    @Min(0)
    @Max(3)
    private Integer spiceLevel;

    @JsonIgnore
    private boolean spiceLevelSupplied;

    public boolean wasSpiceLevelSupplied() {
        return spiceLevelSupplied;
    }

    public void setSpiceLevel(Integer spiceLevel) {
        this.spiceLevel = spiceLevel;
        this.spiceLevelSupplied = true;
    }

    /** A true value with an empty allergens string means the merchant declared no listed allergens. */
    private Boolean allergenInfoProvided;
}
