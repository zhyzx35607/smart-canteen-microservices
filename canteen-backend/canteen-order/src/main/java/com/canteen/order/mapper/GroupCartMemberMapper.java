package com.canteen.order.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.canteen.order.entity.GroupCartMember;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface GroupCartMemberMapper extends BaseMapper<GroupCartMember> {

    @Select("SELECT * FROM group_cart_member WHERE cart_id = #{cartId} AND user_id = #{userId} FOR UPDATE")
    GroupCartMember lockByCartAndUser(@Param("cartId") Long cartId, @Param("userId") Long userId);
}
