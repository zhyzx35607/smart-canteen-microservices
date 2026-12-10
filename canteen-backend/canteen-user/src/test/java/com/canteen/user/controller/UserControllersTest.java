package com.canteen.user.controller;

import com.canteen.user.dto.*;
import com.canteen.user.service.AuthService;
import com.canteen.user.service.UserProfileService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class UserControllersTest {

    private MockMvc mockMvc;

    private final ObjectMapper objectMapper = new ObjectMapper();

    private AuthService authService;

    private UserProfileService userProfileService;

    @BeforeEach
    void setUp() {
        authService = mock(AuthService.class);
        userProfileService = mock(UserProfileService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(
                new AuthController(authService), new UserController(userProfileService)
        ).build();
    }

    @Test
    @DisplayName("POST /auth/register - 注册")
    void testRegister() throws Exception {
        TokenResponse tokenResp = TokenResponse.builder()
                .accessToken("access-token")
                .refreshToken("refresh-token")
                .expiresIn(900L)
                .userId(1L)
                .build();
        when(authService.register(any(RegisterRequest.class))).thenReturn(tokenResp);

        RegisterRequest req = new RegisterRequest();
        req.setPhone("13955550107");
        req.setPassword("password123");

        mockMvc.perform(post("/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.accessToken").value("access-token"));
    }

    @Test
    @DisplayName("POST /auth/login - 登录")
    void testLogin() throws Exception {
        TokenResponse tokenResp = TokenResponse.builder()
                .accessToken("access-token")
                .refreshToken("refresh-token")
                .expiresIn(900L)
                .userId(1L)
                .build();
        when(authService.login(any(LoginRequest.class))).thenReturn(tokenResp);

        LoginRequest req = new LoginRequest();
        req.setPhone("13955550107");
        req.setLoginType("password");
        req.setPassword("password123");

        mockMvc.perform(post("/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessToken").value("access-token"));
    }

    @Test
    @DisplayName("GET /users/me - 获取当前用户")
    void testGetMe() throws Exception {
        UserVO vo = new UserVO();
        vo.setId(1L);
        vo.setPhone("13955550107");
        vo.setNickname("测试用户");
        when(userProfileService.getMe(1L)).thenReturn(vo);

        mockMvc.perform(get("/users/me")
                        .header("X-User-Id", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.phone").value("13955550107"));
    }
}
