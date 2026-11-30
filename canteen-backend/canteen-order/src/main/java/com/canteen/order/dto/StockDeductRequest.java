package com.canteen.order.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
public class StockDeductRequest {

    private Long orderId;
    private String businessDate;
    private List<StockItem> items;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StockItem {
        private Long dishId;
        private Integer quantity;
    }
}
