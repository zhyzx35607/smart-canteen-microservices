package com.canteen.gateway.filter;

import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.util.UUID;
import java.util.regex.Pattern;

@Slf4j
@Component
public class TraceIdGlobalFilter implements GlobalFilter, Ordered {

    public static final String TRACE_ID_HEADER = "X-Trace-Id";
    public static final String TRACE_ID_MDC = "traceId";
    private static final Pattern VALID_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        String incoming = exchange.getRequest().getHeaders().getFirst(TRACE_ID_HEADER);
        String traceId = incoming != null && VALID_ID.matcher(incoming).matches()
                ? incoming : UUID.randomUUID().toString().replace("-", "");
        ServerHttpRequest request = exchange.getRequest().mutate()
                .headers(headers -> headers.set(TRACE_ID_HEADER, traceId))
                .build();
        exchange.getResponse().getHeaders().set(TRACE_ID_HEADER, traceId);
        return Mono.defer(() -> withTrace(traceId,
                        () -> chain.filter(exchange.mutate().request(request).build())))
                .doOnError(error -> withTrace(traceId, () -> {
                    log.debug("Gateway request failed: {}", request.getPath(), error);
                    return null;
                }))
                .contextWrite(context -> context.put(TRACE_ID_MDC, traceId));
    }

    static <T> T withTrace(String traceId, java.util.function.Supplier<T> action) {
        String previous = MDC.get(TRACE_ID_MDC);
        if (traceId != null) MDC.put(TRACE_ID_MDC, traceId);
        try {
            return action.get();
        } finally {
            if (previous == null) MDC.remove(TRACE_ID_MDC);
            else MDC.put(TRACE_ID_MDC, previous);
        }
    }

    @Override
    public int getOrder() {
        return -100;
    }
}
