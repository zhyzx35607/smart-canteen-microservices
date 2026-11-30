package com.canteen.order.service;

import com.canteen.order.listener.OrderTimeoutListener;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.function.Consumer;

import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OrderTimeoutListenerTest {
    @InjectMocks OrderTimeoutListener listener;
    @Mock OrderService orders;

    @Test void numericTimeoutMessageIsProcessed() {
        listener.orderTimeout().accept("12");
        verify(orders).timeoutCancel(12L);
    }

    @Test void invalidTimeoutPayloadIsIgnored() {
        listener.orderTimeout().accept("order-12");
        verifyNoInteractions(orders);
    }

    @Test void emptyTimeoutPayloadIsIgnored() {
        listener.orderTimeout().accept("");
        verifyNoInteractions(orders);
    }

    @Test void nullTimeoutPayloadIsIgnored() {
        listener.orderTimeout().accept(null);
        verifyNoInteractions(orders);
    }

    @Test void timeoutProcessingFailureIsRetriedByMessageBroker() {
        doThrow(new IllegalStateException()).when(orders).timeoutCancel(12L);
        org.junit.jupiter.api.Assertions.assertThrows(IllegalStateException.class,
                () -> listener.orderTimeout().accept("12"));
        verify(orders).timeoutCancel(12L);
    }

    @Test void negativeNumericIdIsPassedToServiceForValidation() {
        listener.orderTimeout().accept("-1");
        verify(orders).timeoutCancel(-1L);
    }

    @Test void overflowPayloadIsIgnored() {
        listener.orderTimeout().accept("999999999999999999999999");
        verifyNoInteractions(orders);
    }

    @Test void whitespacePayloadIsIgnored() {
        listener.orderTimeout().accept(" 12 ");
        verifyNoInteractions(orders);
    }

    @Test void consumerCanProcessMultipleMessages() {
        Consumer<String> consumer = listener.orderTimeout();
        consumer.accept("1");
        consumer.accept("2");
        verify(orders).timeoutCancel(1L);
        verify(orders).timeoutCancel(2L);
    }

    @Test void validZeroIdIsPassedToService() {
        listener.orderTimeout().accept("0");
        verify(orders).timeoutCancel(0L);
    }

    @Test void repeatedDeliveryIsSafeForServiceIdempotency() {
        listener.orderTimeout().accept("7");
        listener.orderTimeout().accept("7");
        verify(orders, times(2)).timeoutCancel(7L);
    }

    @Test void timeoutListenerBeanReturnsConsumer() {
        org.junit.jupiter.api.Assertions.assertNotNull(listener.orderTimeout());
    }
}
