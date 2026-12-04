package com.canteen.menu.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.time.LocalTime;

@Data
public class InventoryAvailabilityRequest {
    @NotNull
    private LocalTime availableFrom;

    @NotNull
    private LocalTime availableUntil;

    @NotBlank
    @Size(max = 255)
    private String reason;
}
