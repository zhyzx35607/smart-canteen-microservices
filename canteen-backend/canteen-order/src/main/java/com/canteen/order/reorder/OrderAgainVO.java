package com.canteen.order.reorder;

import lombok.Data;

import java.time.LocalDate;
import java.util.List;

@Data
public class OrderAgainVO {
    private Long sourceOrderId;
    private Long merchantId;
    private Integer originalTotalCents;
    private LocalDate date;
    private String pickupWindow;
    private Long previewTotalCents;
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
        private Long previewAmountCents;
    }
}
