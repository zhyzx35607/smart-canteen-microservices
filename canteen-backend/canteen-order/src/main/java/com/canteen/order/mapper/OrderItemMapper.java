package com.canteen.order.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.canteen.order.entity.OrderItem;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface OrderItemMapper extends BaseMapper<OrderItem> {
    record DishUsage(long dishId, long units) {}

    @Select("""
            SELECT i.dish_id, SUM(i.quantity) AS units
            FROM order_item i JOIN orders o ON o.id = i.order_id
            WHERE o.placed_at >= #{start} AND o.placed_at < #{end} AND o.deleted_at IS NULL
              AND o.status NOT IN ('CANCELLED', 'CANCELED', 'TIMEOUT_CLOSED')
            GROUP BY i.dish_id
            """)
    List<DishUsage> countReservedUnits(@Param("start") LocalDateTime start, @Param("end") LocalDateTime end);

    @Select("""
            SELECT i.dish_id, SUM(i.quantity) AS units
            FROM order_item i JOIN orders o ON o.id = i.order_id
            WHERE o.placed_at >= #{start} AND o.placed_at < #{end} AND o.deleted_at IS NULL
              AND o.status IN ('PAID', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP',
                               'WAITING_PICKUP', 'PICKED_UP', 'COMPLETED')
            GROUP BY i.dish_id
            """)
    List<DishUsage> countPaidUnits(@Param("start") LocalDateTime start, @Param("end") LocalDateTime end);

}
