package com.canteen.order.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.canteen.order.entity.DishReview;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface DishReviewMapper extends BaseMapper<DishReview> {

    @Select("""
            SELECT COALESCE(ROUND(AVG(rating), 1), 0.0) AS averageRating, COUNT(*) AS reviewCount
            FROM dish_review WHERE dish_id = #{dishId}
            """)
    Summary selectSummary(@Param("dishId") long dishId);

    @Select("""
            SELECT id, rating, content, created_at AS createdAt, updated_at AS updatedAt
            FROM dish_review
            WHERE dish_id = #{dishId}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{pageSize} OFFSET #{offset}
            """)
    List<DishReview> selectDishReviews(@Param("dishId") long dishId,
                                      @Param("pageSize") int pageSize,
                                      @Param("offset") long offset);

    @Select("""
            SELECT r.id, r.order_id AS orderId, r.order_item_id AS orderItemId,
                   r.rating, r.content, r.created_at AS createdAt, r.updated_at AS updatedAt
            FROM dish_review r
            JOIN order_item i ON i.id = r.order_item_id
            JOIN orders o ON o.id = i.order_id
            WHERE r.dish_id = #{dishId} AND r.user_id = #{userId} AND o.user_id = #{userId}
              AND o.status = 'COMPLETED' AND o.deleted_at IS NULL
            ORDER BY r.updated_at DESC, r.id DESC
            """)
    List<DishReview> selectCurrentUserReviews(@Param("dishId") long dishId, @Param("userId") long userId);

    @Select("""
            SELECT i.id AS orderItemId, i.dish_id AS dishId, o.status
            FROM order_item i
            JOIN orders o ON o.id = i.order_id
            WHERE o.id = #{orderId} AND i.id = #{orderItemId}
              AND o.user_id = #{userId} AND o.deleted_at IS NULL
            """)
    ReviewTarget findReviewTarget(@Param("orderId") long orderId,
                                  @Param("orderItemId") long orderItemId,
                                  @Param("userId") long userId);

    @Insert("""
            INSERT INTO dish_review (order_id, order_item_id, dish_id, user_id, rating, content)
            VALUES (#{orderId}, #{orderItemId}, #{dishId}, #{userId}, #{rating}, #{content})
            """)
    int insertReview(DishReview review);

    @Update("""
            UPDATE dish_review SET rating = #{rating}, content = #{content}, updated_at = CURRENT_TIMESTAMP
            WHERE order_item_id = #{orderItemId} AND user_id = #{userId}
            """)
    int updateReview(@Param("orderItemId") long orderItemId,
                     @Param("userId") long userId,
                     @Param("rating") int rating,
                     @Param("content") String content);

    @Delete("DELETE FROM dish_review WHERE order_item_id = #{orderItemId} AND user_id = #{userId}")
    int deleteReview(@Param("orderItemId") long orderItemId, @Param("userId") long userId);

    record Summary(java.math.BigDecimal averageRating, long reviewCount) {
    }

    record ReviewTarget(long orderItemId, long dishId, String status) {
    }
}
