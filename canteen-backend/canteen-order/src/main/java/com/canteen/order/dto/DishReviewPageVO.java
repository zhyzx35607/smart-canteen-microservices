package com.canteen.order.dto;

import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

@Data
public class DishReviewPageVO {

    private Long dishId;

    private BigDecimal averageRating;

    private long reviewCount;

    private int page;

    private int pageSize;

    private List<Review> reviews;

    private Review currentUserReview;

    private List<OrderReview> currentUserReviews;

    @Data
    public static class Review {
        private Long id;
        private Integer rating;
        private String content;
        private LocalDateTime createdAt;
        private LocalDateTime updatedAt;
    }

    @Data
    public static class OrderReview {
        private Long id;
        private Long orderId;
        private Long orderItemId;
        private Integer rating;
        private String content;
        private LocalDateTime createdAt;
        private LocalDateTime updatedAt;
    }
}
