package com.canteen.menu.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.canteen.menu.entity.DailyMenuItem;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface DailyMenuItemMapper extends BaseMapper<DailyMenuItem> {

    String STOCK_COLUMNS = """
            SELECT i.id, i.daily_menu_id, i.dish_id, i.stock_init, i.stock_left, i.stock_adjustment,
                   i.sold_out, COALESCE(i.availability_from, m.sell_start) AS availability_from,
                   COALESCE(i.availability_until, m.sell_end) AS availability_until,
                   i.created_at, i.updated_at
            FROM daily_menu_item i JOIN daily_menu m ON m.id = i.daily_menu_id
            """;
    String STOCK_FOR_DATE = STOCK_COLUMNS + """
            WHERE i.dish_id = #{dishId} AND m.biz_date = #{date} AND m.deleted_at IS NULL
            """;

    @Select(STOCK_FOR_DATE + " FOR UPDATE")
    DailyMenuItem lockStock(@Param("dishId") long dishId, @Param("date") LocalDate date);

    @Select(STOCK_FOR_DATE)
    DailyMenuItem findStock(@Param("dishId") long dishId, @Param("date") LocalDate date);

    @Select(STOCK_COLUMNS + """
            WHERE m.biz_date = #{date} AND m.merchant_id = #{merchantId} AND m.deleted_at IS NULL
            """)
    List<DailyMenuItem> findMerchantStocks(@Param("merchantId") long merchantId, @Param("date") LocalDate date);

    @Select(STOCK_COLUMNS + """
            WHERE m.biz_date = #{date} AND m.deleted_at IS NULL
            """)
    List<DailyMenuItem> findDailyStocks(LocalDate date);

    @Update("""
            UPDATE daily_menu_item SET stock_left = stock_left + #{delta}, updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND stock_left + #{delta} >= 0
            """)
    int adjustStock(@Param("id") long id, @Param("delta") int delta);

    @Update("""
            UPDATE daily_menu_item SET stock_left = #{stockLeft},
                stock_adjustment = #{adjustment}, updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id}
            """)
    int recordEstimate(@Param("id") long id, @Param("stockLeft") int stockLeft,
                       @Param("adjustment") int adjustment);

    @Update("UPDATE daily_menu_item SET sold_out = #{soldOut}, updated_at = CURRENT_TIMESTAMP WHERE id = #{id}")
    int updateSoldOut(@Param("id") long id, @Param("soldOut") boolean soldOut);

    @Update("UPDATE daily_menu_item SET availability_from = #{from}, availability_until = #{until}, updated_at = CURRENT_TIMESTAMP WHERE id = #{id}")
    int updateAvailability(@Param("id") long id, @Param("from") java.time.LocalTime from,
                           @Param("until") java.time.LocalTime until);
}
