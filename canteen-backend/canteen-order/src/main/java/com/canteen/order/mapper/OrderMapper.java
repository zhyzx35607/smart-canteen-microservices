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

    @Select("SELECT * FROM orders WHERE pickup_code = #{pickupCode} AND deleted_at IS NULL ORDER BY id DESC LIMIT 1")
    Order findByPickupCode(String pickupCode);

    @Select("SELECT * FROM orders WHERE pickup_code = #{pickupCode} AND deleted_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE")
    Order lockByPickupCode(String pickupCode);

    @Update("UPDATE orders SET pickup_code = NULL WHERE id = #{id} AND deleted_at IS NULL")
    int clearPickupCode(Long id);

    @Insert("""
            INSERT INTO pickup_window_capacity (merchant_id, biz_date, pickup_window, capacity, reserved_count)
            VALUES (#{merchantId}, #{date}, #{pickupWindow}, #{capacity}, 0)
            ON DUPLICATE KEY UPDATE capacity = capacity
            """)
    int ensurePickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                  @Param("pickupWindow") String pickupWindow, @Param("capacity") int capacity);

    @Select("""
            SELECT capacity, reserved_count AS reservedCount FROM pickup_window_capacity
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
            """)
    PickupWindowCapacity findPickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                                   @Param("pickupWindow") String pickupWindow);

    record PickupWindowCapacity(int capacity, int reservedCount) {}

    @Update("""
            UPDATE pickup_window_capacity
            SET reserved_count = reserved_count + 1
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
              AND reserved_count < capacity
            """)
    int reservePickupWindow(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                            @Param("pickupWindow") String pickupWindow);

    @Update("""
            UPDATE pickup_window_capacity
            SET reserved_count = reserved_count - 1
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
              AND reserved_count > 0
            """)
    int releasePickupWindow(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                            @Param("pickupWindow") String pickupWindow);

    @Update("""
            UPDATE pickup_window_capacity SET capacity = #{capacity}
            WHERE merchant_id = #{merchantId} AND biz_date = #{date} AND pickup_window = #{pickupWindow}
              AND #{capacity} >= reserved_count
            """)
    int updatePickupWindowCapacity(@Param("merchantId") long merchantId, @Param("date") LocalDate date,
                                  @Param("pickupWindow") String pickupWindow, @Param("capacity") int capacity);
}
