package com.canteen.user.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

@Data
public class SavedMealRequest {

    @NotBlank
    @Size(max = 80)
    private String name;

    @NotNull
    @Positive
    private Long merchantId;

    @NotEmpty
    @Size(max = 50)
    @Valid
    private List<Item> items;

    @Data
    public static class Item {
        @NotNull
        @Positive
        private Long dishId;

        @NotNull
        @Positive
        @jakarta.validation.constraints.Max(100)
        private Integer quantity;
    }
}
