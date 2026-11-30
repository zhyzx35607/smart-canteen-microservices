package com.canteen.user.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("user")
public class User {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String phone;

    private String studentNo;

    private String passwordHash;

    private String nickname;

    private String role;

    @TableField("merchant_id")
    private Long merchantId;

    private String avatar;

    private Integer status;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updatedAt;

    @TableLogic(delval = "NOW()", value = "NULL")
    private LocalDateTime deletedAt;
}
