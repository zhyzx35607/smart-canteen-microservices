package com.canteen.pickup.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.pickup.dto.*;
import com.canteen.pickup.feign.OrderServiceClient;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.time.Instant;

@Slf4j
@Service
@RequiredArgsConstructor
public class PickupQueueService {

    private final StringRedisTemplate stringRedisTemplate;
    private final OrderServiceClient orderServiceClient;
    private final SimpMessagingTemplate messagingTemplate;
    private final ObjectMapper objectMapper;

    private static final String QUEUE_PREFIX = "queue:";
    private static final String CURRENT_PREFIX = "queue:current:";
    private static final String HISTORY_PREFIX = "queue:history:";
    private static final String CODE_PREFIX = "code:";
    private static final String CODE_COUNTER_PREFIX = "pickup:counter:";
    private static final String PREP_PREFIX = "queue:prep:";
    private static final String ETA_PREFIX = "queue:eta:";

    /**
     * 入队
     */
    public void enqueue(PickupEnqueueRequest req) {
        String queueKey = QUEUE_PREFIX + req.getCounterId();
        String codeKey = CODE_PREFIX + req.getCounterId() + ":" + req.getPickupCode();

        QueueEntry entry = new QueueEntry(req.getOrderId(), req.getPickupCode(), req.getUserId());

        try {
            String json = objectMapper.writeValueAsString(entry);
            Long inserted = stringRedisTemplate.execute(ENQUEUE_SCRIPT,
                    List.of("queue:orders:" + req.getCounterId(), queueKey), String.valueOf(req.getOrderId()), json);
            if (inserted == null) {
                // Keep graceful compatibility with deployments that have not loaded the Lua script yet.
                Long firstEnqueue = stringRedisTemplate.opsForSet()
                        .add("queue:orders:" + req.getCounterId(), String.valueOf(req.getOrderId()));
                if (firstEnqueue == null || firstEnqueue == 0L) return;
                stringRedisTemplate.opsForList().rightPush(queueKey, json);
            } else if (inserted == 0L) {
                return;
            }
            // 反向索引: pickupCode -> orderId
            stringRedisTemplate.opsForValue().set(codeKey, String.valueOf(req.getOrderId()), 24, TimeUnit.HOURS);
            // 反向索引: pickupCode -> counterId（核销时按取餐码定位窗口）
            stringRedisTemplate.opsForValue()
                    .set(CODE_COUNTER_PREFIX + req.getPickupCode(), req.getCounterId(), 24, TimeUnit.HOURS);
        } catch (JsonProcessingException e) {
            throw new RuntimeException("序列化队列条目失败", e);
        }

        log.info("Enqueued: counterId={}, orderId={}", req.getCounterId(), req.getOrderId());
    }

    /**
     * 叫号
     */
    public QueueEntry call(String counterId) {
        String queueKey = QUEUE_PREFIX + counterId;
        String currentKey = CURRENT_PREFIX + counterId;
        String historyKey = HISTORY_PREFIX + counterId;

        // 从队列头部取一个
        String json = stringRedisTemplate.opsForList().leftPop(queueKey);
        if (json == null) {
            throw new BusinessException(ResultCode.PICKUP_QUEUE_EMPTY);
        }

        QueueEntry entry;
        try {
            entry = objectMapper.readValue(json, QueueEntry.class);
        } catch (JsonProcessingException e) {
            throw new RuntimeException("反序列化队列条目失败", e);
        }

        // 设置当前叫号
        try {
            stringRedisTemplate.opsForValue().set(currentKey, objectMapper.writeValueAsString(entry), 24, TimeUnit.HOURS);
        } catch (JsonProcessingException e) {
            throw new RuntimeException(e);
        }

        // 加入历史
        stringRedisTemplate.opsForList().rightPush(historyKey, json);
        // 截断历史保留50条
        stringRedisTemplate.opsForList().trim(historyKey, -50, -1);

        publishEta(counterId);

        // 通过 WebSocket 广播叫号事件
        CallEvent event = new CallEvent(counterId, entry, "CALL");
        broadcastEvent(counterId, event);

        log.info("Called: counterId={}, orderId={}", counterId, entry.getOrderId());
        return entry;
    }

    /**
     * 核销
     */
    public void verify(VerifyRequest req, Long merchantId) {
        String counterId = req.getCounterId();
        if (counterId == null || counterId.isBlank()) {
            counterId = findCounterByCode(req.getPickupCode());
        }
        if (counterId == null) {
            throw new BusinessException(ResultCode.PICKUP_CODE_NOT_FOUND);
        }

        String codeKey = CODE_PREFIX + counterId + ":" + req.getPickupCode();
        String orderIdStr = stringRedisTemplate.opsForValue().get(codeKey);

        if (orderIdStr == null) {
            throw new BusinessException(ResultCode.PICKUP_CODE_NOT_FOUND);
        }

        // 调用订单服务更新状态（InternalTokenInterceptor 自动注入 token）
        Long orderId = Long.valueOf(orderIdStr);
        Result<Void> result = orderServiceClient.markPickedUp(orderId, req.getPickupCode(), merchantId);
        if (result == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (result.getCode() != ResultCode.SUCCESS.getCode()) {
            throw new BusinessException(result.getCode(), result.getMessage());
        }

        removePickup(counterId, orderId, req.getPickupCode());

        log.info("Verified: counterId={}, orderId={}", counterId, orderIdStr);
    }

    /**
     * 从待取队列或当前叫号中移除指定订单。其他订单的叫号状态保持不变。
     */
    public void removePickup(String counterId, long orderId, String pickupCode) {
        Long removed = stringRedisTemplate.execute(REMOVE_PICKUP_SCRIPT, List.of(
                        QUEUE_PREFIX + counterId,
                        CURRENT_PREFIX + counterId,
                        CODE_PREFIX + counterId + ":" + pickupCode,
                        CODE_COUNTER_PREFIX + pickupCode,
                        "queue:orders:" + counterId,
                        PREP_PREFIX + counterId + ":" + orderId),
                String.valueOf(orderId), pickupCode, counterId);
        publishEta(counterId);
        if (removed != null && removed == 1L) {
            broadcastEvent(counterId, new CallEvent(counterId, null, "VERIFY"));
        }
    }

    public record EtaEntry(long orderId, int position, long etaSeconds, Instant estimatedReadyAt) {}

    public void addPreparation(String counterId, long orderId, int workSeconds) {
        if (workSeconds < 1 || workSeconds > 86400) {
            throw new IllegalArgumentException("workSeconds must be between 1 and 86400");
        }
        stringRedisTemplate.opsForValue().set(PREP_PREFIX + counterId + ":" + orderId,
                String.valueOf(workSeconds), 24, TimeUnit.HOURS);
        publishEta(counterId);
    }

    public void removePreparation(String counterId, long orderId) {
        stringRedisTemplate.delete(PREP_PREFIX + counterId + ":" + orderId);
        publishEta(counterId);
    }

    public List<EtaEntry> getEta(String counterId) {
        List<String> queued = stringRedisTemplate.opsForList().range(QUEUE_PREFIX + counterId, 0, -1);
        List<EtaEntry> estimates = new ArrayList<>();
        long elapsed = 0;
        int position = 0;
        for (QueueEntry entry : parseEntries(queued)) {
            position++;
            String estimate = stringRedisTemplate.opsForValue().get(
                    PREP_PREFIX + counterId + ":" + entry.getOrderId());
            long work = parseWorkSeconds(estimate);
            elapsed = Math.addExact(elapsed, work);
            estimates.add(new EtaEntry(entry.getOrderId(), position, elapsed, Instant.now().plusSeconds(elapsed)));
        }
        return estimates;
    }

    private long parseWorkSeconds(String value) {
        if (value == null) return 120;
        try {
            long seconds = Long.parseLong(value);
            return seconds > 0 ? seconds : 120;
        } catch (NumberFormatException e) {
            log.warn("Invalid preparation estimate: {}", value);
            return 120;
        }
    }

    private void publishEta(String counterId) {
        List<EtaEntry> estimates = getEta(counterId);
        try {
            messagingTemplate.convertAndSend("/topic/eta/" + counterId, estimates);
        } catch (Exception e) {
            log.error("ETA WebSocket broadcast failed: counterId={}", counterId, e);
        }
    }

    private static final org.springframework.data.redis.core.script.DefaultRedisScript<Long> ENQUEUE_SCRIPT;
    static {
        ENQUEUE_SCRIPT = new org.springframework.data.redis.core.script.DefaultRedisScript<>();
        ENQUEUE_SCRIPT.setScriptText("""
                if redis.call('SADD', KEYS[1], ARGV[1]) == 0 then return 0 end
                redis.call('RPUSH', KEYS[2], ARGV[2])
                return 1
                """);
        ENQUEUE_SCRIPT.setResultType(Long.class);
    }

    private static final org.springframework.data.redis.core.script.DefaultRedisScript<Long> REMOVE_PICKUP_SCRIPT;
    static {
        REMOVE_PICKUP_SCRIPT = new org.springframework.data.redis.core.script.DefaultRedisScript<>();
        REMOVE_PICKUP_SCRIPT.setScriptText("""
                local expectedOrderId = ARGV[1]
                local expectedCode = ARGV[2]
                local counterId = ARGV[3]
                if redis.call('GET', KEYS[3]) ~= expectedOrderId then return 0 end

                local entries = redis.call('LRANGE', KEYS[1], 0, -1)
                local writeIndex = 0
                for readIndex, entry in ipairs(entries) do
                    local ok, decoded = pcall(cjson.decode, entry)
                    local matches = ok and tostring(decoded.orderId) == expectedOrderId
                            and decoded.pickupCode == expectedCode
                    if not matches then
                        if writeIndex ~= readIndex - 1 then
                            redis.call('LSET', KEYS[1], writeIndex, entry)
                        end
                        writeIndex = writeIndex + 1
                    end
                end
                if writeIndex == 0 then
                    redis.call('DEL', KEYS[1])
                else
                    redis.call('LTRIM', KEYS[1], 0, writeIndex - 1)
                end

                local current = redis.call('GET', KEYS[2])
                if current then
                    local ok, decoded = pcall(cjson.decode, current)
                    if ok and tostring(decoded.orderId) == expectedOrderId
                            and decoded.pickupCode == expectedCode then
                        redis.call('DEL', KEYS[2])
                    end
                end

                redis.call('DEL', KEYS[3])
                if redis.call('GET', KEYS[4]) == counterId then redis.call('DEL', KEYS[4]) end
                redis.call('SREM', KEYS[5], expectedOrderId)
                redis.call('DEL', KEYS[6])
                return 1
                """);
        REMOVE_PICKUP_SCRIPT.setResultType(Long.class);
    }

    /**
     * 获取大屏数据
     */
    public QueueScreenVO getScreenData(String counterId) {
        QueueScreenVO vo = new QueueScreenVO();
        vo.setCounterId(counterId);

        // 当前叫号
        String currentKey = CURRENT_PREFIX + counterId;
        String currentJson = stringRedisTemplate.opsForValue().get(currentKey);
        if (currentJson != null) {
            try {
                vo.setCurrentCalling(objectMapper.readValue(currentJson, QueueEntry.class));
            } catch (JsonProcessingException e) {
                log.error("解析当前叫号数据失败", e);
            }
        }

        // 等待队列
        String queueKey = QUEUE_PREFIX + counterId;
        List<String> queueJsonList = stringRedisTemplate.opsForList().range(queueKey, 0, -1);
        vo.setWaitingList(parseEntries(queueJsonList));

        // 历史记录
        String historyKey = HISTORY_PREFIX + counterId;
        List<String> historyJsonList = stringRedisTemplate.opsForList().range(historyKey, -10, -1);
        vo.setHistoryList(parseEntries(historyJsonList));

        return vo;
    }

    private List<QueueEntry> parseEntries(List<String> jsonList) {
        if (jsonList == null) return new ArrayList<>();
        List<QueueEntry> entries = new ArrayList<>();
        for (String json : jsonList) {
            try {
                entries.add(objectMapper.readValue(json, QueueEntry.class));
            } catch (JsonProcessingException e) {
                log.error("解析队列条目失败: errorType={}", e.getClass().getSimpleName());
            }
        }
        return entries;
    }

    private String findCounterByCode(String pickupCode) {
        return stringRedisTemplate.opsForValue().get(CODE_COUNTER_PREFIX + pickupCode);
    }

    private void broadcastEvent(String counterId, CallEvent event) {
        try {
            messagingTemplate.convertAndSend("/topic/screen/" + counterId, event);
        } catch (Exception e) {
            log.error("WebSocket broadcast failed: counterId={}", counterId, e);
        }
    }
}
