package com.canteen.gateway.filter;

import com.canteen.common.util.JwtTokenProvider;
import io.jsonwebtoken.Claims;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.util.List;
import reactor.core.scheduler.Schedulers;

@Slf4j
@Component
@RequiredArgsConstructor
public class JwtAuthGlobalFilter implements GlobalFilter, Ordered {

    private final JwtTokenProvider jwtTokenProvider;
    private final StringRedisTemplate stringRedisTemplate;

    @Value("${gateway.auth.whitelist:/api/menu/**,/api/user/auth/**,/api/order/orders/pickup-windows,/ws/screen/**,/actuator/**,/api/pickup/queues/**}")
    private List<String> whitelist;

    private static final String BLACKLIST_PREFIX = "jwt:bl:";

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        String traceId = exchange.getRequest().getHeaders().getFirst(TraceIdGlobalFilter.TRACE_ID_HEADER);
        return Mono.fromCallable(() -> TraceIdGlobalFilter.withTrace(traceId, () -> authenticate(exchange)))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(request -> {
                    if (request.isEmpty()) return exchange.getResponse().setComplete();
                    ServerWebExchange forwarded = exchange.mutate().request(request.get()).build();
                    return Mono.defer(() -> TraceIdGlobalFilter.withTrace(traceId, () -> chain.filter(forwarded)));
                });
    }

    private java.util.Optional<ServerHttpRequest> authenticate(ServerWebExchange exchange) {
        ServerHttpRequest request = exchange.getRequest().mutate().headers(headers -> {
            headers.remove("X-User-Id");
            headers.remove("X-User-Role");
            headers.remove("X-Merchant-Id");
        }).build();
        String path = request.getURI().getPath();
        HttpMethod method = request.getMethod();
        boolean merchantAction = requiresMerchant(path, method);
        boolean publicReviewRead = HttpMethod.GET.equals(method)
                && path.matches("/api/order/reviews/dishes/\\d+/?");

        if (!merchantAction && isWhitelisted(path)) {
            return java.util.Optional.of(request);
        }

        // 提取 Token
        String authHeader = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            if (publicReviewRead) return java.util.Optional.of(request);
            log.warn("Missing or invalid Authorization header, path={}", path);
            exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
            return java.util.Optional.empty();
        }

        String token = authHeader.substring(7);

        // 校验 JWT
        if (!jwtTokenProvider.validate(token)) {
            log.warn("Invalid JWT token, path={}", path);
            exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
            return java.util.Optional.empty();
        }

        // 检查黑名单
        try {
            Claims claims = jwtTokenProvider.parseToken(token);
            String jti = claims.getId();
            if (jti != null) {
                Boolean blacklisted = stringRedisTemplate.hasKey(BLACKLIST_PREFIX + jti);
                if (Boolean.TRUE.equals(blacklisted)) {
                    log.warn("Token is blacklisted, jti={}", jti);
                    exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
                    return java.util.Optional.empty();
                }
            }

            // 将用户信息传递到下游
            Long userId = Long.valueOf(claims.getSubject());
            String role = claims.get("role", String.class);
            Long merchantId = claims.get("merchantId", Long.class);

            if (merchantAction && ((!"merchant".equalsIgnoreCase(role) && !"admin".equalsIgnoreCase(role))
                    || ("merchant".equalsIgnoreCase(role) && merchantId == null))) {
                exchange.getResponse().setStatusCode(HttpStatus.FORBIDDEN);
                return java.util.Optional.empty();
            }

            ServerHttpRequest mutatedRequest = request.mutate()
                    .header("X-User-Id", String.valueOf(userId))
                    .header("X-User-Role", role != null ? role : "")
                    .headers(headers -> {
                        if (merchantId != null) headers.set("X-Merchant-Id", String.valueOf(merchantId));
                    })
                    .build();

            return java.util.Optional.of(mutatedRequest);
        } catch (Exception e) {
            log.error("JWT parsing error: errorType={}", e.getClass().getSimpleName());
            exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
            return java.util.Optional.empty();
        }
    }

    private boolean requiresMerchant(String path, HttpMethod method) {
        if (HttpMethod.GET.equals(method) || HttpMethod.HEAD.equals(method)) {
            return path.startsWith("/api/menu/dishes/analysis/")
                    || path.equals("/api/menu/inventory")
                    || path.matches("/api/menu/inventory/\\d+/history/?");
        }
        return (path.startsWith("/api/menu/")
                    && !path.equals("/api/menu/auth/login")
                    && !path.equals("/api/menu/auth/register"))
                || path.matches("/api/pickup/queues/[^/]+/call/?")
                || (path.equals("/api/pickup/pickups/verify"))
                || (HttpMethod.PUT.equals(method) && path.equals("/api/order/orders/pickup-windows"))
                || (path.startsWith("/api/order/orders/") && path.matches(".+/(accept|start|ready|substitute)/?"));
    }

    private boolean isWhitelisted(String path) {
        if (whitelist == null) return false;
        return whitelist.stream().anyMatch(pattern -> {
            if (pattern.endsWith("/**")) {
                String base = pattern.substring(0, pattern.length() - 3);
                return path.equals(base) || path.startsWith(base + "/");
            }
            return path.equals(pattern);
        });
    }

    @Override
    public int getOrder() {
        return -50;
    }
}
