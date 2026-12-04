package com.canteen.menu.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class InventoryQuantityRequest {
    @Min(0)
    @Max(100000)
    @NotNull
    private Integer stockLeft;

    @NotBlank
    @Size(max = 255)
    private String reason;
}
