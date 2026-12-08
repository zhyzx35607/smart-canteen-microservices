package com.canteen.menu.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalTime;

@Data
@TableName("merchant_window_period")
public class WindowHoursPeriod {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long merchantId;
    private Integer dayOfWeek;
    private LocalTime openTime;
    private LocalTime closeTime;
}
