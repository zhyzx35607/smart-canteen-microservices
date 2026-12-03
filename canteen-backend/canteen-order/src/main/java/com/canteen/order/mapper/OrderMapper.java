package com.canteen.order.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.canteen.order.entity.Order;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;

@Mapper
public interface OrderMapper extends BaseMapper<Order> {
    @Select("SELECT * FROM orders WHERE id = #{id} AND deleted_at IS NULL FOR UPDATE")
    Order lockById(Long id);

    @Insert("""
            INSERT INTO pickup_window_capacity (merchant_id, biz_date, pickup_window, capacity)
            VALUES (#{merchantId}, #{date}, #{pickupWindow}, #{capacity})
            ON DUPLICATE KEY UPDATE capacity = capacity
            """)
    int ensurePickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                  @Param("pickupWindow") String pickupWindow, @Param("capacity") int capacity);

    @Select("""
            SELECT capacity FROM pickup_window_capacity
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
            FOR UPDATE
            """)
    Integer lockPickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                     @Param("pickupWindow") String pickupWindow);

    @Select("""
            SELECT capacity FROM pickup_window_capacity
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
            """)
    Integer findPickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                     @Param("pickupWindow") String pickupWindow);

    @Update("""
            UPDATE pickup_window_capacity SET capacity = #{capacity}
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
            """)
    int updatePickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                  @Param("pickupWindow") String pickupWindow, @Param("capacity") int capacity);
}
