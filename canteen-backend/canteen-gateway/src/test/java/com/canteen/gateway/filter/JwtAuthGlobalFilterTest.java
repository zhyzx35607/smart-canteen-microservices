package com.canteen.gateway.filter;

import com.canteen.common.util.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.publisher.Mono;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class JwtAuthGlobalFilterTest {

    private JwtTokenProvider jwtTokenProvider;
    private StringRedisTemplate redis;
    private GatewayFilterChain chain;
    private JwtAuthGlobalFilter filter;

    @BeforeEach
    void setUp() {
        jwtTokenProvider = mock(JwtTokenProvider.class);
        redis = mock(StringRedisTemplate.class);
        chain = mock(GatewayFilterChain.class);
        when(chain.filter(any())).thenReturn(Mono.empty());

        filter = new JwtAuthGlobalFilter(jwtTokenProvider, redis);
        ReflectionTestUtils.setField(filter, "whitelist",
                List.of("/api/menu/**", "/api/user/auth/**", "/api/order/orders/pickup-windows", "/ws/screen/**", "/actuator/**"));
    }

    @Test
    @DisplayName("白名单路径直接放行，不校验 Token")
    void testWhitelistPassThrough() {
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/user/auth/login").build());

        filter.filter(exchange, chain).block();

        verify(chain).filter(any());
        verifyNoInteractions(jwtTokenProvider);
    }

    @Test
    @DisplayName("顾客无需登录即可查看可预约的取餐时段")
    void testPickupWindowReadPassesWithoutToken() {
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/order/orders/pickup-windows?merchantId=1").build());

        filter.filter(exchange, chain).block();

        verify(chain).filter(any());
        verifyNoInteractions(jwtTokenProvider);
    }

    @Test
    @DisplayName("取餐时段容量修改需要认证")
    void testPickupWindowUpdateRequiresAuthentication() {
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.put("/api/order/orders/pickup-windows?merchantId=1").build());

        filter.filter(exchange, chain).block();

        assertEquals(HttpStatus.UNAUTHORIZED, exchange.getResponse().getStatusCode());
        verify(chain, never()).filter(any());
    }

    @Test
    @DisplayName("顾客菜单公开读取仍可匿名访问")
    void testDailyMenuReadPassesWithoutToken() {
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/menu/daily?merchantId=1").build());

        filter.filter(exchange, chain).block();

        verify(chain).filter(any());
        verifyNoInteractions(jwtTokenProvider);
    }

    @Test
    @DisplayName("缺少 Authorization header 返回 401")
    void testMissingAuthHeader() {
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/menu/inventory?merchantId=1").build());

        filter.filter(exchange, chain).block();

        assertEquals(HttpStatus.UNAUTHORIZED, exchange.getResponse().getStatusCode());
        verify(chain, never()).filter(any());
    }

    @Test
    @DisplayName("无效 Token 返回 401")
    void testInvalidToken() {
        when(jwtTokenProvider.validate("bad")).thenReturn(false);
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/menu/inventory?merchantId=1")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer bad").build());

        filter.filter(exchange, chain).block();

        assertEquals(HttpStatus.UNAUTHORIZED, exchange.getResponse().getStatusCode());
    }
}
