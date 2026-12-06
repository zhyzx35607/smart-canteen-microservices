package com.canteen.order.dto;

import lombok.Data;

import java.util.List;

@Data
public class OrderAgainVO {
    private Long sourceOrderId;
    private Long merchantId;
    private List<Item> items;

    @Data
    public static class Item {
        private Long dishId;
        private String dishName;
        private Integer currentPriceCents;
        private Integer stockLeft;
        private Boolean available;
        private String reason;
        private Integer originalQuantity;
        private Integer orderedQuantity;
        private Integer selectedQuantity;
    }
}
