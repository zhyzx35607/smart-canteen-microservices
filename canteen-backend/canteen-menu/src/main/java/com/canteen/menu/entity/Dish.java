package com.canteen.menu.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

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
    /** True when the merchant explicitly reviewed and declared allergen information. */
    private Boolean allergenInfoProvided;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updatedAt;

    @TableLogic(delval = "NOW()", value = "NULL")
    private LocalDateTime deletedAt;
}
