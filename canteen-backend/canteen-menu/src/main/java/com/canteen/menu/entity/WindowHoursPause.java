package com.canteen.menu.entity;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("merchant_window_pause")
public class WindowHoursPause {

    @TableId
    private Long merchantId;
    private Boolean paused;
    private LocalDateTime resumeAt;
    private String pauseReason;
}
