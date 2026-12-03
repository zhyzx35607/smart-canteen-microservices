package com.canteen.order.dto;

import lombok.Data;

import java.util.List;

@Data
public class StockReplaceRequest {

    private Long orderId;
    private String businessDate;
    private List<StockDeductRequest.StockItem> currentItems;
    private List<StockDeductRequest.StockItem> replacementItems;
}
