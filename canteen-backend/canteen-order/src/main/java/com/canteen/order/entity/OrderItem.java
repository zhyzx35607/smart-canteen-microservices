package com.canteen.order.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("order_item")
public class OrderItem {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long orderId;

    private Long dishId;

    private String dishNameSnapshot;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String ingredientsSnapshot;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String allergensSnapshot;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String dietaryTagsSnapshot;

    private Boolean allergenInfoProvidedSnapshot;

    private Integer unitPrice;

    private Integer quantity;

    private String note;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createdAt;
}
