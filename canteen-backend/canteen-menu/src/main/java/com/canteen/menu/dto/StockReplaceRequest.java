package com.canteen.menu.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
public class StockReplaceRequest {

    private Long orderId;
    private String businessDate;
    private List<StockItem> currentItems;
    private List<StockItem> replacementItems;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StockItem {
        private Long dishId;
        private Integer quantity;
    }
}
