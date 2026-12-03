package com.canteen.menu.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;

@Mapper
public interface StockReservationMapper {
    record Reservation(long orderId, LocalDate businessDate, String quantities, String state) {}

    @Select("""
            SELECT order_id, business_date, quantities, state
            FROM stock_reservation WHERE order_id = #{orderId} FOR UPDATE
            """)
    Reservation lock(long orderId);

    @Insert("""
            INSERT INTO stock_reservation (order_id, business_date, quantities, state)
            VALUES (#{orderId}, #{date}, #{quantities}, 'RESERVED')
            """)
    void reserve(@Param("orderId") long orderId, @Param("date") LocalDate date,
                 @Param("quantities") String quantities);

    @Update("UPDATE stock_reservation SET state = 'RESTORED' WHERE order_id = #{orderId}")
    void restore(long orderId);

    @Update("""
            UPDATE stock_reservation SET quantities = #{quantities}
            WHERE order_id = #{orderId} AND state = 'RESERVED'
            """)
    int replaceQuantities(@Param("orderId") long orderId, @Param("quantities") String quantities);
}
