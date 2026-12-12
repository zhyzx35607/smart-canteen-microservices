package com.canteen.order.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("group_cart")
public class GroupCart {

    public static final String STATUS_OPEN = "OPEN";
    public static final String STATUS_EXPIRED = "EXPIRED";
    public static final String STATUS_SUBMITTED = "SUBMITTED";

    @TableId(type = IdType.AUTO)
    private Long id;
    private String code;
    private Long merchantId;
    private Long creatorUserId;
    private String status;
    private LocalDateTime createdAt;
    private LocalDateTime expiresAt;
    private Long submittedOrderId;
    private Integer totalCents;
}
