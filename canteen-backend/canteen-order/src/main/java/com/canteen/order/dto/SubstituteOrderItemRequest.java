package com.canteen.order.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import lombok.Data;

@Data
public class SubstituteOrderItemRequest {

    @NotNull
    @Positive
    private Long dishId;

    @NotNull
    @Positive
    private Long substituteDishId;
}
