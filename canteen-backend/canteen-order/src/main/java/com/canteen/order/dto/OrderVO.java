package com.canteen.order.dto;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Data
public class OrderVO {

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
    private String pickupCode;
    private LocalDateTime placedAt;
    private LocalDateTime acceptedAt;
    private LocalDateTime readyAt;
    private LocalDateTime pickedAt;
    private LocalDateTime canceledAt;
    private String cancelReason;
    private List<OrderItemVO> items;

    @Data
    public static class OrderItemVO {
        private Long id;
        private Long dishId;
        private String dishNameSnapshot;
        private String ingredientsSnapshot;
        private String allergensSnapshot;
        private String dietaryTagsSnapshot;
        private Boolean allergenInfoProvidedSnapshot;
        private Integer unitPrice;
        private Integer quantity;
        private String note;
    }
}
