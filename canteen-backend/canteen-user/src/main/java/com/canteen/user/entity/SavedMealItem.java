package com.canteen.user.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

@Data
@TableName("user_saved_meal_item")
public class SavedMealItem {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long savedMealId;

    private Long dishId;

    private String dishNameSnapshot;

    private Integer quantity;

    private Integer savedPriceCents;
}
