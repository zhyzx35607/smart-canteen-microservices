package com.canteen.pickup.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.pickup.dto.*;
import com.canteen.pickup.feign.OrderServiceClient;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.ListOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PickupQueueServiceTest {

    @InjectMocks
    private PickupQueueService pickupQueueService;

    @Mock
    private StringRedisTemplate stringRedisTemplate;

    @Mock
    private OrderServiceClient orderServiceClient;

    @Mock
    private SimpMessagingTemplate messagingTemplate;

    private ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        // Inject objectMapper manually since it's not a Spring bean in test
        try {
            var field = PickupQueueService.class.getDeclaredField("objectMapper");
            field.setAccessible(true);
            field.set(pickupQueueService, objectMapper);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("入队成功")
    void testEnqueue() {
        var listOps = mock(ListOperations.class);
        var valueOps = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForList()).thenReturn(listOps);
        when(stringRedisTemplate.opsForValue()).thenReturn(valueOps);
        when(stringRedisTemplate.execute(any(), anyList(), any(), any())).thenReturn(null);
        when(stringRedisTemplate.opsForSet()).thenReturn(mock(org.springframework.data.redis.core.SetOperations.class));
        when(stringRedisTemplate.opsForSet().add(anyString(), anyString())).thenReturn(1L);

        PickupEnqueueRequest req = new PickupEnqueueRequest(1L, "C01000001", 100L, "C01");
        pickupQueueService.enqueue(req);

        verify(stringRedisTemplate).execute(any(), anyList(), eq("1"), anyString());
        verify(listOps).rightPush(eq("queue:C01"), anyString());
        verify(valueOps).set(eq("code:C01:C01000001"), eq("1"), eq(24L), eq(TimeUnit.HOURS));
    }

    @Test
    @DisplayName("叫号成功: 队列有元素")
    void testCallSuccess() {
        var listOps = mock(ListOperations.class);
        var valueOps = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForList()).thenReturn(listOps);
        when(stringRedisTemplate.opsForValue()).thenReturn(valueOps);
        when(stringRedisTemplate.opsForList().range("queue:C01", 0, -1)).thenReturn(List.of());

        QueueEntry entry = new QueueEntry(1L, "C01000001", 100L);
        try {
            String json = objectMapper.writeValueAsString(entry);
            when(listOps.leftPop("queue:C01")).thenReturn(json);
        } catch (Exception e) {
            fail("JSON serialization failed");
        }

        QueueEntry result = pickupQueueService.call("C01");

        assertNotNull(result);
        assertEquals(1L, result.getOrderId());
        assertEquals("C01000001", result.getPickupCode());
        verify(messagingTemplate).convertAndSend(eq("/topic/screen/C01"), any(CallEvent.class));
    }

    @Test
    @DisplayName("叫号失败: 队列为空")
    void testCallEmptyQueue() {
        var listOps = mock(ListOperations.class);
        when(stringRedisTemplate.opsForList()).thenReturn(listOps);
        when(listOps.leftPop("queue:C01")).thenReturn(null);

        BusinessException ex = assertThrows(BusinessException.class,
                () -> pickupQueueService.call("C01"));
        assertEquals(ResultCode.PICKUP_QUEUE_EMPTY.getCode(), ex.getCode());
    }

    @Test
    @DisplayName("核销成功")
    void testVerify() {
        var valueOps = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get("code:C01:C01000001")).thenReturn("1");
        when(orderServiceClient.markPickedUp(1L, "C01000001", 7L)).thenReturn(Result.success());
        var listOps = mock(ListOperations.class);
        when(stringRedisTemplate.opsForList()).thenReturn(listOps);
        when(listOps.range("queue:C01", 0, -1)).thenReturn(List.of());
        when(stringRedisTemplate.execute(any(), anyList(), any(), any(), any())).thenReturn(1L);

        VerifyRequest req = new VerifyRequest();
        req.setCounterId("C01");
        req.setPickupCode("C01000001");

        pickupQueueService.verify(req, 7L);

        verify(orderServiceClient).markPickedUp(1L, "C01000001", 7L);
        ArgumentCaptor<CallEvent> eventCaptor = ArgumentCaptor.forClass(CallEvent.class);
        verify(messagingTemplate).convertAndSend(eq("/topic/screen/C01"), eventCaptor.capture());
        assertEquals("VERIFY", eventCaptor.getValue().getType());
        assertNull(eventCaptor.getValue().getCurrentCalling());
    }

    @Test
    @DisplayName("订单服务拒绝核销时保留取餐队列和取餐码")
    void testVerifyDoesNotRemovePickupAfterOrderServiceFailure() {
        var valueOps = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get("code:C01:C01000001")).thenReturn("1");
        when(orderServiceClient.markPickedUp(1L, "C01000001", 7L))
                .thenReturn(Result.fail(ResultCode.ORDER_STATUS_ILLEGAL));

        VerifyRequest req = new VerifyRequest();
        req.setCounterId("C01");
        req.setPickupCode("C01000001");

        BusinessException ex = assertThrows(BusinessException.class,
                () -> pickupQueueService.verify(req, 7L));

        assertEquals(ResultCode.ORDER_STATUS_ILLEGAL.getCode(), ex.getCode());
        assertEquals(ResultCode.ORDER_STATUS_ILLEGAL.getMessage(), ex.getMessage());
        verify(stringRedisTemplate, never()).execute(any(), anyList(), any(), any(), any());
        verify(valueOps, never()).set(anyString(), anyString(), anyLong(), any());
    }

    @Test
    @DisplayName("订单服务无响应时返回服务暂不可用并保留队列")
    void testVerifyDoesNotRemovePickupAfterNullOrderServiceResponse() {
        var valueOps = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get("code:C01:C01000001")).thenReturn("1");

        VerifyRequest req = new VerifyRequest();
        req.setCounterId("C01");
        req.setPickupCode("C01000001");

        BusinessException ex = assertThrows(BusinessException.class,
                () -> pickupQueueService.verify(req, 7L));

        assertEquals(ResultCode.GATEWAY_SERVICE_UNAVAILABLE.getCode(), ex.getCode());
        verify(stringRedisTemplate, never()).execute(any(), anyList(), any(), any(), any());
    }

    @Test
    @DisplayName("核销失败: 取餐码不存在")
    void testVerifyCodeNotFound() {
        var valueOps = mock(ValueOperations.class);
        when(stringRedisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get(anyString())).thenReturn(null);

        VerifyRequest req = new VerifyRequest();
        req.setPickupCode("INVALID");

        BusinessException ex = assertThrows(BusinessException.class,
                () -> pickupQueueService.verify(req, 7L));
        assertEquals(ResultCode.PICKUP_CODE_NOT_FOUND.getCode(), ex.getCode());
    }
}
