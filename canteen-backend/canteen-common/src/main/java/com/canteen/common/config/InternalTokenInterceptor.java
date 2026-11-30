package com.canteen.common.config;

import com.canteen.common.util.TraceIdFilter;
import feign.RequestInterceptor;
import org.slf4j.MDC;
import feign.RequestTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class InternalTokenInterceptor implements RequestInterceptor {

    private static final String HEADER = "X-Internal-Token";

    @Value("${internal.token}")
    private String internalToken;

    @Override
    public void apply(RequestTemplate template) {
        template.header(HEADER, internalToken);
        String traceId = MDC.get(TraceIdFilter.TRACE_ID_MDC);
        if (traceId != null) {
            template.header(TraceIdFilter.TRACE_ID_HEADER, traceId);
        }
    }
}
