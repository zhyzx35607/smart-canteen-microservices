package com.canteen.order.dto;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Data
public class GroupCartVO {

    private String code;
    private Long merchantId;
    private Long creatorUserId;
    private String status;
    private LocalDateTime createdAt;
    private LocalDateTime expiresAt;
    private Long submittedOrderId;
    private Integer totalCents;
    private List<Member> members;

    @Data
    public static class Member {
        private Long memberId;
        private Long userId;
        private Boolean isCreator;
        private String status;
        private LocalDateTime joinedAt;
        private LocalDateTime leftAt;
        private Integer subtotalCents;
        private List<Item> items;
    }

    @Data
    public static class Item {
        private Long id;
        private Long dishId;
        private String dishName;
        private Integer unitPriceCents;
        private Integer quantity;
        private String note;
        private Integer lineTotalCents;
    }
}
