package com.canteen.order.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class PickupWindowCapacityRequest {

    @NotBlank
    private String pickupWindow;

    @NotNull
    @Min(0)
    @Max(500)
    private Integer capacity;
}
