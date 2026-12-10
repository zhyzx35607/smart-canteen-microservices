package com.canteen.order.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class DishReviewRequest {

    @NotNull(message = "请选择评分")
    @Min(value = 1, message = "评分范围为 1 至 5 分")
    @Max(value = 5, message = "评分范围为 1 至 5 分")
    private Integer rating;

    @NotBlank(message = "请填写简短评价")
    @Size(max = 200, message = "评价最多 200 字")
    private String content;
}
