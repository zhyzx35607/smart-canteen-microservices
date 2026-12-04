package com.canteen.menu.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;
import java.time.LocalTime;

@Data
@TableName("inventory_adjustment")
public class InventoryAdjustment {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long menuItemId;
    private Long dishId;
    private Long merchantId;
    private Long operatorId;
    private String action;
    private String reason;
    private Integer stockBefore;
    private Integer stockAfter;
    private Boolean soldOutBefore;
    private Boolean soldOutAfter;
    private LocalTime availabilityFromBefore;
    private LocalTime availabilityUntilBefore;
    private LocalTime availabilityFromAfter;
    private LocalTime availabilityUntilAfter;
    private LocalDateTime createdAt;
}
