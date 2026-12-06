package com.canteen.order.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import lombok.Data;

@Data
public class FavoriteRequest {

    @NotNull
    @Positive
    private Long merchantId;
}
