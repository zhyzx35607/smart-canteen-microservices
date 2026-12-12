package com.canteen.order.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class SubmitGroupCartRequest {

    @NotBlank
    private String pickupWindow;
}
