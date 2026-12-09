package com.canteen.user.dto;

import lombok.Data;

import java.time.LocalTime;

@Data
public class FavoriteVO {
    private Long dishId;
    private Long merchantId;
    private String merchantName;
    private String counterId;
    private String dishName;
    private Integer currentPriceCents;
    private Integer stockLeft;
    private Boolean available;
    private String availabilityStatus;
    private LocalTime availabilityFrom;
    private LocalTime availabilityUntil;
    private String reason;
}
