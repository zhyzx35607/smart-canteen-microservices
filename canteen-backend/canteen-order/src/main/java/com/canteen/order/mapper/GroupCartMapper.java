package com.canteen.order.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.canteen.order.entity.GroupCart;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface GroupCartMapper extends BaseMapper<GroupCart> {

    @Select("SELECT * FROM group_cart WHERE code = #{code} FOR UPDATE")
    GroupCart lockByCode(@Param("code") String code);
}
