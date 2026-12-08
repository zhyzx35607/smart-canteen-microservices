package com.canteen.user.service;

import com.canteen.user.dto.UserVO;
import com.canteen.user.entity.User;
import com.canteen.user.mapper.UserMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class UserProfileServiceTest {

    @Mock
    private UserMapper userMapper;

    @InjectMocks
    private UserProfileService userProfileService;

    @Test
    void merchantProfileIncludesMerchantId() {
        User merchant = new User();
        merchant.setId(17L);
        merchant.setRole("merchant");
        merchant.setMerchantId(42L);
        when(userMapper.selectById(17L)).thenReturn(merchant);

        UserVO profile = userProfileService.getMe(17L);

        assertEquals("merchant", profile.getRole());
        assertEquals(42L, profile.getMerchantId());
    }
}
