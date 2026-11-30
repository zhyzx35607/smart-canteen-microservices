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

    String STOCK_FOR_DATE = """
            SELECT i.* FROM daily_menu_item i JOIN daily_menu m ON m.id = i.daily_menu_id
            WHERE i.dish_id = #{dishId} AND m.biz_date = #{date} AND m.deleted_at IS NULL
            """;

    @Select(STOCK_FOR_DATE + " FOR UPDATE")
    DailyMenuItem lockStock(@Param("dishId") long dishId, @Param("date") LocalDate date);

    @Select(STOCK_FOR_DATE)
    DailyMenuItem findStock(@Param("dishId") long dishId, @Param("date") LocalDate date);

    @Select("""
            SELECT i.* FROM daily_menu_item i JOIN daily_menu m ON m.id = i.daily_menu_id
            WHERE m.biz_date = #{date} AND m.merchant_id = #{merchantId} AND m.deleted_at IS NULL
            """)
    List<DailyMenuItem> findMerchantStocks(@Param("merchantId") long merchantId, @Param("date") LocalDate date);

    @Select("""
            SELECT i.* FROM daily_menu_item i JOIN daily_menu m ON m.id = i.daily_menu_id
            WHERE m.biz_date = #{date} AND m.deleted_at IS NULL
            """)
    List<DailyMenuItem> findDailyStocks(LocalDate date);

    @Update("""
            UPDATE daily_menu_item SET stock_left = stock_left + #{delta}
            WHERE id = #{id} AND stock_left + #{delta} >= 0
            """)
    int adjustStock(@Param("id") long id, @Param("delta") int delta);

    @Update("""
            UPDATE daily_menu_item SET stock_left = #{stockLeft},
                stock_adjustment = #{adjustment}
            WHERE id = #{id}
            """)
    int recordEstimate(@Param("id") long id, @Param("stockLeft") int stockLeft,
                       @Param("adjustment") int adjustment);
}
