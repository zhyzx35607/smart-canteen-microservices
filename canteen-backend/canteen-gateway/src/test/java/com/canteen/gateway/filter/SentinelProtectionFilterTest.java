package com.canteen.gateway.filter;

import com.alibaba.csp.sentinel.slots.block.RuleConstant;
import com.alibaba.csp.sentinel.slots.block.degrade.DegradeRule;
import com.alibaba.csp.sentinel.slots.block.degrade.DegradeRuleManager;
import com.alibaba.csp.sentinel.slots.block.flow.param.ParamFlowRule;
import com.alibaba.csp.sentinel.slots.block.flow.param.ParamFlowRuleManager;
import com.canteen.gateway.config.SentinelGatewayConfig;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.route.Route;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.springframework.cloud.gateway.support.ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR;

class SentinelProtectionFilterTest {
    private final SentinelProtectionFilter filter = new SentinelProtectionFilter(new ObjectMapper());

    @AfterEach
    void clearRules() {
        ParamFlowRuleManager.loadRules(List.of());
        DegradeRuleManager.loadRules(List.of());
    }

    @Test
    void limitsOnlyTheHotDish() {
        ParamFlowRuleManager.loadRules(List.of(new ParamFlowRule(SentinelGatewayConfig.DISH_HOTSPOT)
                .setParamIdx(0).setCount(1).setDurationInSec(10)));
        assertNull(dishResponse(101));
        assertEquals(HttpStatus.TOO_MANY_REQUESTS, dishResponse(101));
        assertNull(dishResponse(102));
    }

    @Test
    void slowBackendOpensCircuitAndReturnsRetryableFallback() {
        DegradeRuleManager.loadRules(List.of(new DegradeRule(SentinelGatewayConfig.BACKEND_RESOURCE + "order")
                .setGrade(RuleConstant.DEGRADE_GRADE_RT).setCount(10)
                .setMinRequestAmount(3).setSlowRatioThreshold(0.5).setStatIntervalMs(10_000)
                .setTimeWindow(5)));
        var routedSamples = new AtomicInteger();
        var first = orderExchange();
        filter.filter(first, ignored -> {
            routedSamples.incrementAndGet();
            return Mono.empty();
        }).block();
        for (int sample = 0; sample < 2; sample++) {
            var slow = orderExchange();
            filter.filter(slow, ignored -> {
                routedSamples.incrementAndGet();
                return Mono.delay(Duration.ofMillis(30)).then();
            }).block();
        }
        assertEquals(3, routedSamples.get());

        var next = orderExchange();
        filter.filter(next, ignored -> Mono.error(new AssertionError("Circuit should block routing"))).block();
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, next.getResponse().getStatusCode());
        assertEquals("5", next.getResponse().getHeaders().getFirst("Retry-After"));
    }

    private org.springframework.http.HttpStatusCode dishResponse(int dishId) {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/menu/dishes/" + dishId + "/stock"));
        filter.filter(exchange, ignored -> Mono.empty()).block();
        return exchange.getResponse().getStatusCode();
    }

    private MockServerWebExchange orderExchange() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/order/orders"));
        exchange.getAttributes().put(GATEWAY_ROUTE_ATTR,
                Route.async().id("order").uri("lb://order-service").predicate(ignored -> true).build());
        return exchange;
    }
}
