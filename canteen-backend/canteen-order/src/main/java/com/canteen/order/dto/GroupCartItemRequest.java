package com.canteen.order.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class GroupCartItemRequest {

    @NotNull
    @Positive
    private Long dishId;

    @NotNull
    @Positive
    @Max(100)
    private Integer quantity;

    @Size(max = 200)
    private String note;
}
