package com.canteen.gateway.filter;

import com.alibaba.csp.sentinel.AsyncEntry;
import com.alibaba.csp.sentinel.EntryType;
import com.alibaba.csp.sentinel.SphU;
import com.alibaba.csp.sentinel.slots.block.BlockException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.gateway.config.SentinelGatewayConfig;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.cloud.gateway.route.Route;
import org.springframework.core.Ordered;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.util.regex.Pattern;

import static org.springframework.cloud.gateway.support.ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR;

@Component
public class SentinelProtectionFilter implements GlobalFilter, Ordered {

    private static final Pattern DISH_PATH = Pattern.compile("/api/menu/dishes/([1-9][0-9]{0,18})(?:/stock)?/?");
    private final ObjectMapper mapper;

    public SentinelProtectionFilter(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        return Mono.defer(() -> {
            var request = exchange.getRequest();
            var dish = DISH_PATH.matcher(request.getPath().value());
            if (HttpMethod.GET.equals(request.getMethod()) && dish.matches()) {
                Object[] key = {dish.group(1)};
                try {
                    SphU.asyncEntry(SentinelGatewayConfig.DISH_HOTSPOT, EntryType.IN, 1, key).exit(1, key);
                } catch (BlockException ignored) {
                    return reject(exchange, HttpStatus.TOO_MANY_REQUESTS, ResultCode.GATEWAY_RATE_LIMITED);
                }
            }

            Route route = exchange.getAttribute(GATEWAY_ROUTE_ATTR);
            if (route == null || !SentinelGatewayConfig.PROTECTED_ROUTES.contains(route.getId())) {
                return chain.filter(exchange);
            }
            AsyncEntry entry;
            try {
                entry = SphU.asyncEntry(SentinelGatewayConfig.BACKEND_RESOURCE + route.getId(), EntryType.OUT);
            } catch (BlockException ignored) {
                return reject(exchange, HttpStatus.SERVICE_UNAVAILABLE, ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
            }
            long startedAt = System.nanoTime();
            return Mono.defer(() -> chain.filter(exchange))
                    .doOnError(error -> entry.setError(error))
                    .doFinally(signal -> entry.exit(elapsedMillis(startedAt), null));
        });
    }

    private static int elapsedMillis(long startedAt) {
        return (int) Math.min(Integer.MAX_VALUE,
                java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt));
    }

    private Mono<Void> reject(ServerWebExchange exchange, HttpStatus status, ResultCode code) {
        var response = exchange.getResponse();
        response.setStatusCode(status);
        response.getHeaders().setContentType(MediaType.APPLICATION_JSON);
        response.getHeaders().set("Retry-After", status == HttpStatus.TOO_MANY_REQUESTS ? "1" : "5");
        var result = Result.fail(code);
        result.setTraceId(exchange.getRequest().getHeaders().getFirst(TraceIdGlobalFilter.TRACE_ID_HEADER));
        try {
            return response.writeWith(Mono.just(response.bufferFactory().wrap(mapper.writeValueAsBytes(result))));
        } catch (JsonProcessingException e) {
            return Mono.error(e);
        }
    }

    @Override
    public int getOrder() {
        return -10;
    }
}
