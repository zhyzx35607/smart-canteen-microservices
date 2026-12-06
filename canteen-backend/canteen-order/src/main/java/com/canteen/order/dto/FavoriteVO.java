package com.canteen.order.dto;

import lombok.Data;

@Data
public class FavoriteVO {
    private Long dishId;
    private Long merchantId;
    private String dishName;
    private Integer currentPriceCents;
    private Integer stockLeft;
    private Boolean available;
    private String reason;
}
