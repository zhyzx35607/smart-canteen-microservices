package com.canteen.order.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

import java.util.List;

@Data
public class PlaceOrderRequest {

    @NotNull(message = "商户ID不能为空")
    private Long merchantId;

    @NotBlank(message = "请选择取餐时段")
    private String pickupWindow;

    @NotEmpty(message = "订单明细不能为空")
    @Size(max = 50)
    private List<@NotNull @Valid OrderItemDTO> items;

    @Data
    public static class OrderItemDTO {
        @NotNull(message = "菜品ID不能为空")
        private Long dishId;
        @NotNull(message = "数量不能为空")
        @Positive
        @Max(100)
        private Integer quantity;

        @Size(max = 200, message = "口味备注不能超过200字")
        private String note;
    }
}
