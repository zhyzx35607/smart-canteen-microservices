package com.canteen.gateway.config;

import com.alibaba.csp.sentinel.adapter.gateway.common.rule.GatewayFlowRule;
import com.alibaba.csp.sentinel.adapter.gateway.common.rule.GatewayRuleManager;
import com.alibaba.csp.sentinel.adapter.gateway.sc.callback.GatewayCallbackManager;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.alibaba.csp.sentinel.slots.block.RuleConstant;
import com.alibaba.csp.sentinel.slots.block.degrade.DegradeRule;
import com.alibaba.csp.sentinel.slots.block.degrade.DegradeRuleManager;
import com.alibaba.csp.sentinel.slots.block.flow.param.ParamFlowRule;
import com.alibaba.csp.sentinel.slots.block.flow.param.ParamFlowRuleManager;
import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.reactive.function.server.ServerResponse;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Sentinel 网关粗粒度路由限流。
 * 与 RateLimitFilter 协同：本类按路由 ID 设全局 QPS 上限，作为兜底保护；
 * RateLimitFilter 在路由内部按 IP/用户做精细限流，二者叠加生效。
 */
@Configuration
public class SentinelGatewayConfig {

    public static final String DISH_HOTSPOT = "dish-hotspot";
    public static final Set<String> PROTECTED_ROUTES = Set.of("order", "menu", "pickup");
    public static final String BACKEND_RESOURCE = "backend:";

    @Value("${gateway.limits.order-route:50}")
    private int orderRouteLimit = 50;

    @Value("${gateway.limits.dish-hotspot:20}")
    private int dishHotspotLimit = 20;

    @PostConstruct
    public void init() {
        // 限流规则
        Set<GatewayFlowRule> rules = new HashSet<>();
        rules.add(new GatewayFlowRule("user").setCount(100).setIntervalSec(1));
        rules.add(new GatewayFlowRule("menu").setCount(200).setIntervalSec(1));
        rules.add(new GatewayFlowRule("order").setCount(orderRouteLimit).setIntervalSec(1));
        rules.add(new GatewayFlowRule("pickup").setCount(100).setIntervalSec(1));
        GatewayRuleManager.loadRules(rules);

        ParamFlowRuleManager.loadRules(List.of(new ParamFlowRule(DISH_HOTSPOT)
                .setParamIdx(0).setDurationInSec(1).setCount(dishHotspotLimit)));
        DegradeRuleManager.loadRules(PROTECTED_ROUTES.stream()
                .map(route -> new DegradeRule(BACKEND_RESOURCE + route)
                        .setGrade(RuleConstant.DEGRADE_GRADE_RT).setCount(750)
                        .setSlowRatioThreshold(0.6).setMinRequestAmount(10)
                        .setStatIntervalMs(10_000).setTimeWindow(5))
                .toList());

        // 自定义限流响应
        GatewayCallbackManager.setBlockHandler((exchange, t) ->
            ServerResponse.status(HttpStatus.TOO_MANY_REQUESTS)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Result.fail(ResultCode.GATEWAY_RATE_LIMITED)));
    }
}
