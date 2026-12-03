package com.canteen.order.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("orders")
public class Order {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    private Long merchantId;

    private String counterId;

    private String pickupWindow;

    private String status;

    private Integer totalCents;

    private Integer paidCents;

    private Integer refundedCents;

    private LocalDateTime paidAt;

    private String idempotencyKey;

    private String requestFingerprint;

    private String pickupCode;

    private LocalDateTime placedAt;

    private LocalDateTime acceptedAt;

    private LocalDateTime readyAt;

    private LocalDateTime pickedAt;

    private LocalDateTime canceledAt;

    private String cancelReason;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updatedAt;

    @TableLogic(delval = "NOW()", value = "NULL")
    private LocalDateTime deletedAt;

    public static final String STATUS_CREATED = "CREATED";
    public static final String STATUS_PAID = "PAID";
    public static final String STATUS_PREPARING = "PREPARING";
    public static final String STATUS_READY_FOR_PICKUP = "READY_FOR_PICKUP";
    public static final String STATUS_COMPLETED = "COMPLETED";
    public static final String STATUS_CANCELLED = "CANCELLED";
    public static final String STATUS_TIMEOUT_CLOSED = "TIMEOUT_CLOSED";

    public static final String STATUS_PLACED = STATUS_CREATED;
    public static final String STATUS_ACCEPTED = STATUS_PAID;
    public static final String STATUS_WAITING_PICKUP = STATUS_READY_FOR_PICKUP;
    public static final String STATUS_PICKED_UP = STATUS_COMPLETED;
    public static final String STATUS_CANCELED = STATUS_CANCELLED;
}
