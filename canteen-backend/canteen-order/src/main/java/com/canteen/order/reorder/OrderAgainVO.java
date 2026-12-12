package com.canteen.order.reorder;

import lombok.Data;

import java.util.List;

@Data
public class OrderAgainVO {
    private Long sourceOrderId;
    private Long merchantId;
    private List<Item> items;

    @Data
    public static class Item {
        private Long sourceOrderItemId;
        private Long dishId;
        private String dishName;
        private Integer originalPriceCents;
        private Integer currentPriceCents;
        private Boolean priceChanged;
        private Integer stockLeft;
        private Boolean available;
        private String availabilityStatus;
        private String reason;
        private Integer originalQuantity;
        private Integer orderedQuantity;
        private Integer selectedQuantity;
    }
}
