package com.canteen.order.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("group_cart_member")
public class GroupCartMember {

    public static final String STATUS_ACTIVE = "ACTIVE";
    public static final String STATUS_LEFT = "LEFT";

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long cartId;
    private Long userId;
    private Boolean isCreator;
    private String status;
    private LocalDateTime joinedAt;
    private LocalDateTime leftAt;
    private Integer subtotalCents;
}
