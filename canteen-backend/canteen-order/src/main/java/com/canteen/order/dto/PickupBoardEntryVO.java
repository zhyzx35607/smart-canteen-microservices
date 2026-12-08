package com.canteen.order.dto;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class PickupBoardEntryVO {
    private String counterId;
    private String pickupWindow;
    private String pickupCode;
    private LocalDateTime readyAt;
}
