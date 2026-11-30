package com.canteen.gateway.filter;

import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class TraceIdGlobalFilterTest {
 @Test void reusesSafeTraceIdAndRestoresMdc() {
  var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/menu/dishes").header("X-Trace-Id","checkout_42").build());
  GatewayFilterChain chain = mock(GatewayFilterChain.class);
  when(chain.filter(any())).thenAnswer(invocation -> { var forwarded=(org.springframework.web.server.ServerWebExchange)invocation.getArgument(0); assertEquals("checkout_42",forwarded.getRequest().getHeaders().getFirst("X-Trace-Id")); assertEquals("checkout_42",MDC.get("traceId")); return Mono.empty(); });
  new TraceIdGlobalFilter().filter(exchange,chain).block();
  assertEquals("checkout_42",exchange.getResponse().getHeaders().getFirst("X-Trace-Id")); assertNull(MDC.get("traceId"));
 }
 @Test void replacesUnsafeExternalTraceId() {
  var exchange=MockServerWebExchange.from(MockServerHttpRequest.get("/api/menu/dishes").header("X-Trace-Id","unsafe trace").build());
  GatewayFilterChain chain=mock(GatewayFilterChain.class); when(chain.filter(any())).thenReturn(Mono.empty());
  new TraceIdGlobalFilter().filter(exchange,chain).block();
  assertTrue(exchange.getResponse().getHeaders().getFirst("X-Trace-Id").matches("[a-f0-9]{32}"));
 }
}
