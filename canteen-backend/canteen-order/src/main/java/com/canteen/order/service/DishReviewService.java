package com.canteen.order.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.order.dto.DishReviewPageVO;
import com.canteen.order.dto.DishReviewRequest;
import com.canteen.order.entity.DishReview;
import com.canteen.order.entity.Order;
import com.canteen.order.mapper.DishReviewMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;

@Service
@RequiredArgsConstructor
public class DishReviewService {

    private static final int MAX_PAGE_SIZE = 20;

    private final DishReviewMapper dishReviewMapper;

    public DishReviewPageVO getDishReviews(long dishId, Long userId, int page, int pageSize) {
        if (dishId <= 0 || page < 1 || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL);
        }

        DishReviewMapper.Summary summary = dishReviewMapper.selectSummary(dishId);
        List<DishReviewPageVO.Review> reviews = dishReviewMapper
                .selectDishReviews(dishId, pageSize, (long) (page - 1) * pageSize)
                .stream().map(this::toReview).toList();

        DishReviewPageVO result = new DishReviewPageVO();
        result.setDishId(dishId);
        result.setAverageRating(summary == null ? BigDecimal.ZERO : summary.averageRating());
        result.setReviewCount(summary == null ? 0 : summary.reviewCount());
        result.setPage(page);
        result.setPageSize(pageSize);
        result.setReviews(reviews);
        result.setCurrentUserReviews(List.of());
        if (userId != null && userId > 0) {
            List<DishReview> currentUserReviews = dishReviewMapper.selectCurrentUserReviews(dishId, userId);
            result.setCurrentUserReviews(currentUserReviews.stream().map(this::toOrderReview).toList());
            if (!currentUserReviews.isEmpty()) {
                result.setCurrentUserReview(toReview(currentUserReviews.get(0)));
            }
        }
        return result;
    }

    @Transactional
    public void createReview(long userId, long orderId, long orderItemId, DishReviewRequest request) {
        DishReviewMapper.ReviewTarget target = requireCompletedItem(userId, orderId, orderItemId);
        if (findByOrderItem(orderItemId) != null) {
            throw new BusinessException(ResultCode.ORDER_IDEMPOTENT_DUPLICATE);
        }

        DishReview review = new DishReview();
        review.setOrderId(orderId);
        review.setOrderItemId(orderItemId);
        review.setDishId(target.dishId());
        review.setUserId(userId);
        review.setRating(request.getRating());
        review.setContent(request.getContent().trim());
        try {
            dishReviewMapper.insertReview(review);
        } catch (DuplicateKeyException duplicate) {
            throw new BusinessException(ResultCode.ORDER_IDEMPOTENT_DUPLICATE);
        }
    }

    @Transactional
    public void updateReview(long userId, long orderId, long orderItemId, DishReviewRequest request) {
        requireCompletedItem(userId, orderId, orderItemId);
        if (dishReviewMapper.updateReview(orderItemId, userId, request.getRating(), request.getContent().trim()) == 0) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
    }

    @Transactional
    public void deleteReview(long userId, long orderId, long orderItemId) {
        requireCompletedItem(userId, orderId, orderItemId);
        if (dishReviewMapper.deleteReview(orderItemId, userId) == 0) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
    }

    private DishReviewMapper.ReviewTarget requireCompletedItem(long userId, long orderId, long orderItemId) {
        if (userId <= 0) throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
        DishReviewMapper.ReviewTarget target = dishReviewMapper.findReviewTarget(orderId, orderItemId, userId);
        if (target == null) throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        if (!Order.STATUS_COMPLETED.equals(target.status())) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL);
        }
        return target;
    }

    private DishReview findByOrderItem(long orderItemId) {
        return dishReviewMapper.selectOne(new LambdaQueryWrapper<DishReview>()
                .eq(DishReview::getOrderItemId, orderItemId));
    }

    private DishReviewPageVO.Review toReview(DishReview source) {
        DishReviewPageVO.Review review = new DishReviewPageVO.Review();
        review.setId(source.getId());
        review.setRating(source.getRating());
        review.setContent(source.getContent());
        review.setCreatedAt(source.getCreatedAt());
        review.setUpdatedAt(source.getUpdatedAt());
        return review;
    }

    private DishReviewPageVO.OrderReview toOrderReview(DishReview source) {
        DishReviewPageVO.OrderReview review = new DishReviewPageVO.OrderReview();
        review.setId(source.getId());
        review.setOrderId(source.getOrderId());
        review.setOrderItemId(source.getOrderItemId());
        review.setRating(source.getRating());
        review.setContent(source.getContent());
        review.setCreatedAt(source.getCreatedAt());
        review.setUpdatedAt(source.getUpdatedAt());
        return review;
    }
}
