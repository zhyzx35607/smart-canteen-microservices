package com.canteen.order.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

@Data
@TableName("group_cart_item")
public class GroupCartItem {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long cartId;
    private Long memberId;
    private Long dishId;
    private String dishName;
    private Integer unitPriceCents;
    private Integer quantity;
    private String note;
    private Integer lineTotalCents;
}
