package com.canteen.menu.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@TableName("dish")
public class Dish {

    @TableId(type = IdType.AUTO)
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
    /** True when the merchant explicitly reviewed and declared allergen information. */
    private Boolean allergenInfoProvided;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updatedAt;

    @TableLogic(delval = "NOW()", value = "NULL")
    private LocalDateTime deletedAt;
}
