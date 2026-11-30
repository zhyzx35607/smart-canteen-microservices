package com.canteen.pickup.service;

import com.canteen.pickup.dto.QueueEntry;
import com.canteen.pickup.feign.OrderServiceClient;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.ListOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PickupEtaTest {
    @Mock StringRedisTemplate redis;
    @Mock OrderServiceClient orders;
    @Mock SimpMessagingTemplate messaging;
    @Mock ObjectMapper mapper;
    @Mock ListOperations<String, String> lists;
    @Mock ValueOperations<String, String> values;
    @InjectMocks PickupQueueService service;

    @Test void emptyQueueHasNoEstimate() {
        when(redis.opsForList()).thenReturn(lists);
        when(lists.range("queue:C1", 0, -1)).thenReturn(List.of());
        assertTrue(service.getEta("C1").isEmpty());
    }

    @Test void eachPositionGetsAccumulatedPrepTime() throws Exception {
        var first = new QueueEntry(1L, "C1-1", 1L);
        var second = new QueueEntry(2L, "C1-2", 2L);
        when(redis.opsForList()).thenReturn(lists);
        when(redis.opsForValue()).thenReturn(values);
        when(lists.range("queue:C1", 0, -1)).thenReturn(List.of("one", "two"));
        when(mapper.readValue("one", QueueEntry.class)).thenReturn(first);
        when(mapper.readValue("two", QueueEntry.class)).thenReturn(second);
        when(values.get("queue:prep:C1:1")).thenReturn("45");
        when(values.get("queue:prep:C1:2")).thenReturn("90");
        var result = service.getEta("C1");
        assertEquals(45, result.get(0).etaSeconds());
        assertEquals(135, result.get(1).etaSeconds());
        assertTrue(result.get(1).estimatedReadyAt().isAfter(result.get(0).estimatedReadyAt()));
    }

    @Test void defaultsMissingPrepEstimateToTwoMinutes() throws Exception {
        var entry = new QueueEntry(3L, "C1-3", 3L);
        when(redis.opsForList()).thenReturn(lists);
        when(redis.opsForValue()).thenReturn(values);
        when(lists.range("queue:C1", 0, -1)).thenReturn(List.of("three"));
        when(mapper.readValue("three", QueueEntry.class)).thenReturn(entry);
        when(values.get("queue:prep:C1:3")).thenReturn(null);
        assertEquals(120, service.getEta("C1").get(0).etaSeconds());
    }

    @Test void invalidPrepEstimateUsesSafeDefault() throws Exception {
        var entry = new QueueEntry(4L, "C1-4", 4L);
        when(redis.opsForList()).thenReturn(lists);
        when(redis.opsForValue()).thenReturn(values);
        when(lists.range("queue:C1", 0, -1)).thenReturn(List.of("four"));
        when(mapper.readValue("four", QueueEntry.class)).thenReturn(entry);
        when(values.get("queue:prep:C1:4")).thenReturn("bad");
        assertEquals(120, service.getEta("C1").get(0).etaSeconds());
    }

    @Test void updatesPreparationEstimateAndBroadcasts() {
        when(redis.opsForValue()).thenReturn(values);
        when(redis.opsForList()).thenReturn(lists);
        when(lists.range("queue:C2", 0, -1)).thenReturn(List.of());
        service.addPreparation("C2", 8L, 200);
        verify(values).set("queue:prep:C2:8", "200", 24, java.util.concurrent.TimeUnit.HOURS);
    }

    @Test void rejectsNonPositivePrepEstimate() {
        assertThrows(IllegalArgumentException.class, () -> service.addPreparation("C2", 8L, 0));
    }

    @Test void rejectsUnboundedPrepEstimate() {
        assertThrows(IllegalArgumentException.class, () -> service.addPreparation("C2", 8L, 86401));
    }

    @Test void removingPrepEstimateDeletesRedisKey() {
        when(redis.opsForList()).thenReturn(lists);
        when(lists.range("queue:C2", 0, -1)).thenReturn(List.of());
        service.removePreparation("C2", 8L);
        verify(redis).delete("queue:prep:C2:8");
    }
}
