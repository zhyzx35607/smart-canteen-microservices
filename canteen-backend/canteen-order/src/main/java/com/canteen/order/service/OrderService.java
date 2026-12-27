package com.canteen.order.service;

import cn.hutool.core.bean.BeanUtil;
import cn.hutool.crypto.digest.DigestUtil;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.Result;
import com.canteen.common.result.ResultCode;
import com.canteen.order.config.RocketMQConfig;
import com.canteen.order.dto.*;
import com.canteen.order.entity.Order;
import com.canteen.order.entity.OrderItem;
import com.canteen.order.feign.*;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Duration;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

@Slf4j
@Service
@RequiredArgsConstructor
public class OrderService {

    public static final Duration PAYMENT_WINDOW = Duration.ofMinutes(30);
    private static final int PICKUP_WINDOW_MINUTES = 30;
    private static final int PICKUP_WINDOW_CAPACITY = 12;
    private static final DateTimeFormatter PICKUP_TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter NEXT_OPEN_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
    private static final Map<String, String> LEGACY_STATUSES = Map.of(
            "PLACED", Order.STATUS_CREATED,
            "ACCEPTED", Order.STATUS_PAID,
            "WAITING_PICKUP", Order.STATUS_READY_FOR_PICKUP,
            "PICKED_UP", Order.STATUS_COMPLETED,
            "CANCELED", Order.STATUS_CANCELLED);

    private final OrderMapper orderMapper;
    private final OrderItemMapper orderItemMapper;
    private final MenuDishClient menuDishClient;
    private final MenuInventoryClient menuInventoryClient;
    private final MenuMerchantClient menuMerchantClient;
    private final MenuDailyClient menuDailyClient;
    private final MenuServiceClient menuServiceClient;
    private final PickupServiceClient pickupServiceClient;
    private final OrderStateMachine orderStateMachine;
    private final StringRedisTemplate stringRedisTemplate;
    private final RocketMQConfig rocketMQConfig;
    private final Clock clock;

    @Transactional
    public OrderVO placeOrder(Long userId, PlaceOrderRequest req, String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 128) {
            throw new BusinessException(ResultCode.ORDER_IDEMPOTENT_DUPLICATE, "需要有效的 Idempotency-Key");
        }

        var quantities = new TreeMap<Long, Integer>();
        var requestedLines = new TreeMap<OrderLine, Integer>();
        for (var item : req.getItems()) {
            quantities.merge(item.getDishId(), item.getQuantity(), Math::addExact);
            requestedLines.merge(new OrderLine(item.getDishId(), normalizeNote(item.getNote())),
                    item.getQuantity(), Math::addExact);
        }
        String keyHash = DigestUtil.sha256Hex(userId + ":" + idempotencyKey);
        String fingerprintInput = req.getMerchantId() + ":" + req.getPickupWindow() + ":" + quantities;
        if (requestedLines.keySet().stream().anyMatch(line -> line.note() != null)) {
            fingerprintInput += ":notes=" + canonicalRequestedLines(requestedLines);
        }
        String fingerprint = DigestUtil.sha256Hex(fingerprintInput);
        var requestQuery = new LambdaQueryWrapper<Order>()
                .eq(Order::getUserId, userId).eq(Order::getIdempotencyKey, keyHash);
        Order existing = orderMapper.selectOne(requestQuery);
        if (existing != null) {
            return replay(existing, fingerprint);
        }

        requireWindowAcceptingOrders(req.getMerchantId());

        PickupWindowsVO.Slot pickupWindow = getPickupWindows(req.getMerchantId()).getSlots().stream()
                .filter(slot -> slot.getValue().equals(req.getPickupWindow()))
                .findFirst()
                .orElseThrow(() -> new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "所选取餐时段不可用"));
        if (pickupWindow.getRemaining() < 1) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "所选取餐时段已约满");
        }

        var merchant = requireData(menuMerchantClient.getMerchant(req.getMerchantId()), ResultCode.MENU_MERCHANT_NOT_FOUND);
        int total = 0;
        var items = new ArrayList<OrderItem>();
        var stockItems = new ArrayList<StockDeductRequest.StockItem>();
        var dishes = new TreeMap<Long, MenuDishClient.DishInfo>();
        for (var requested : quantities.entrySet()) {
            var dish = requireData(menuDishClient.getDish(requested.getKey()), ResultCode.MENU_DISH_NOT_FOUND);
            if (dish.getMerchantId() != null && !Objects.equals(dish.getMerchantId(), req.getMerchantId())) {
                throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
            }
            if (!Integer.valueOf(1).equals(dish.getOnShelf())) {
                throw new BusinessException(ResultCode.MENU_DISH_OFF_SHELF);
            }
            var inventory = requireData(menuInventoryClient.getInventory(dish.getId()), ResultCode.MENU_DISH_NOT_FOUND);
            LocalTime now = LocalTime.now(clock);
            boolean outsideWindow = inventory.getAvailabilityFrom() != null && now.isBefore(inventory.getAvailabilityFrom())
                    || inventory.getAvailabilityUntil() != null && !now.isBefore(inventory.getAvailabilityUntil());
            if (Boolean.TRUE.equals(inventory.getSoldOut()) || inventory.getStockLeft() == null
                    || inventory.getStockLeft() < requested.getValue() || !Boolean.TRUE.equals(inventory.getAvailable())
                    || outsideWindow) {
                throw new BusinessException(ResultCode.MENU_STOCK_INSUFFICIENT, "菜品已售罄或当前不在供应时段");
            }
            dishes.put(dish.getId(), dish);
            stockItems.add(new StockDeductRequest.StockItem(dish.getId(), requested.getValue()));
        }
        for (var requested : requestedLines.entrySet()) {
            var line = requested.getKey();
            var dish = dishes.get(line.dishId());
            var item = new OrderItem();
            item.setDishId(dish.getId());
            item.setDishNameSnapshot(dish.getName());
            item.setIngredientsSnapshot(dish.getIngredients());
            item.setAllergensSnapshot(dish.getAllergens());
            item.setDietaryTagsSnapshot(dish.getDietaryTags());
            item.setAllergenInfoProvidedSnapshot(Boolean.TRUE.equals(dish.getAllergenInfoProvided()));
            item.setUnitPrice(dish.getPriceCents());
            item.setQuantity(requested.getValue());
            item.setNote(line.note());
            items.add(item);
            total = Math.addExact(total, Math.multiplyExact(item.getUnitPrice(), item.getQuantity()));
        }

        requireWindowAcceptingOrders(req.getMerchantId());

        var order = new Order();
        order.setUserId(userId);
        order.setMerchantId(req.getMerchantId());
        order.setCounterId(merchant.getCounterId());
        order.setPickupWindow(req.getPickupWindow());
        order.setStatus(Order.STATUS_CREATED);
        order.setTotalCents(total);
        order.setPaidCents(0);
        order.setRefundedCents(0);
        order.setPlacedAt(LocalDateTime.now(clock));
        order.setPickupCode(nextPickupCode(order.getCounterId()));
        order.setIdempotencyKey(keyHash);
        order.setRequestFingerprint(fingerprint);
        try {
            orderMapper.insert(order);
        } catch (DuplicateKeyException duplicate) {
            var committed = orderMapper.selectOne(requestQuery.last("FOR UPDATE"));
            if (committed == null) {
                throw duplicate;
            }
            return replay(committed, fingerprint);
        }

        if (orderMapper.reservePickupWindow(req.getMerchantId(), LocalDate.now(clock), req.getPickupWindow()) != 1) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "所选取餐时段已约满");
        }

        for (var item : items) {
            item.setOrderId(order.getId());
            orderItemMapper.insert(item);
        }
        var reservation = stockRequest(order, stockItems);
        var synchronization = new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                rocketMQConfig.sendOrderTimeoutMessage(order.getId());
            }

            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    try {
                        requireSuccess(menuServiceClient.restore(reservation));
                    } catch (RuntimeException e) {
                        log.error("Stock compensation failed for order {}", order.getId(), e);
                    }
                }
            }
        };
        TransactionSynchronizationManager.registerSynchronization(synchronization);
        Result<Boolean> deducted = menuServiceClient.deduct(reservation);
        if (deducted == null || deducted.getCode() != 0) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (!Boolean.TRUE.equals(deducted.getData())) {
            throw new BusinessException(ResultCode.MENU_STOCK_INSUFFICIENT);
        }
        return toVO(order, items);
    }

    private String normalizeNote(String note) {
        if (note == null || note.isBlank()) {
            return null;
        }
        return note.trim();
    }

    private String canonicalRequestedLines(TreeMap<OrderLine, Integer> requestedLines) {
        var canonical = new StringBuilder();
        requestedLines.forEach((line, quantity) -> {
            canonical.append(line.dishId()).append(':').append(quantity).append(':');
            if (line.note() == null) {
                canonical.append('-');
            } else {
                canonical.append(line.note().length()).append(':').append(line.note());
            }
            canonical.append(';');
        });
        return canonical.toString();
    }

    private record OrderLine(Long dishId, String note) implements Comparable<OrderLine> {
        @Override
        public int compareTo(OrderLine other) {
            int dishOrder = dishId.compareTo(other.dishId);
            if (dishOrder != 0) {
                return dishOrder;
            }
            if (note == null) {
                return other.note == null ? 0 : -1;
            }
            return other.note == null ? 1 : note.compareTo(other.note);
        }
    }

    private void requireWindowAcceptingOrders(Long merchantId) {
        Result<MenuMerchantClient.WindowHoursStatus> response = menuMerchantClient.getWindowHours(merchantId);
        if (response == null || response.getCode() != 0 || response.getData() == null) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        var window = response.getData();
        if (!"OPEN".equals(window.getStatus()) || !Boolean.TRUE.equals(window.getAcceptingOrders())) {
            String reason = "PAUSED".equals(window.getStatus()) ? "窗口临时暂停接单" : "窗口当前未营业";
            String message = reason + "，暂不能下单";
            if (window.getNextOpenAt() != null) {
                message += "，预计 " + window.getNextOpenAt().format(NEXT_OPEN_TIME) + " 恢复接单";
            }
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, message);
        }
    }

    private OrderVO replay(Order existing, String fingerprint) {
        if (!Objects.equals(existing.getRequestFingerprint(), fingerprint)) {
            throw new BusinessException(ResultCode.ORDER_IDEMPOTENT_DUPLICATE, "幂等键对应不同的下单内容");
        }
        return toVO(existing, orderItems(existing.getId()));
    }

    @Transactional
    public OrderVO payOrder(Long orderId, Long userId) {
        Order order = lockOrder(orderId);
        if (!Objects.equals(order.getUserId(), userId)) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        if (order.getPaidAt() != null) {
            return toVO(order);
        }
        var status = orderStateMachine.transition(order.getStatus(), "pay");
        if (isExpired(order)) {
            throw new BusinessException(ResultCode.ORDER_EXPIRED);
        }
        order.setStatus(status);
        order.setPaidCents(order.getTotalCents());
        order.setPaidAt(LocalDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS));
        orderMapper.updateById(order);
        notifyPreparation(order);
        return toVO(order);
    }

    @Transactional
    public OrderVO acceptOrder(Long orderId) {
        return prepare(orderId, "accept");
    }

    @Transactional
    public OrderVO startPreparing(Long orderId) {
        return prepare(orderId, "start");
    }

    public OrderVO acceptOrder(Long orderId, Long merchantId) {
        return prepare(orderId, "accept", merchantId);
    }

    public OrderVO startPreparing(Long orderId, Long merchantId) {
        return prepare(orderId, "start", merchantId);
    }

    private OrderVO prepare(Long orderId, String event) {
        return prepare(orderId, event, null);
    }

    private OrderVO prepare(Long orderId, String event, Long merchantId) {
        Order order = lockOrder(orderId);
        requireMerchant(order, merchantId);
        order.setStatus(orderStateMachine.transition(order.getStatus(), event));
        order.setAcceptedAt(LocalDateTime.now(clock));
        orderMapper.updateById(order);
        return toVO(order);
    }

    @Transactional
    public OrderVO readyForPickup(Long orderId) {
        return readyForPickup(orderId, null);
    }

    @Transactional
    public OrderVO readyForPickup(Long orderId, Long merchantId) {
        Order order = lockOrder(orderId);
        requireMerchant(order, merchantId);
        order.setStatus(orderStateMachine.transition(order.getStatus(), "ready"));
        order.setReadyAt(LocalDateTime.now(clock));

        if (order.getPickupCode() == null || order.getPickupCode().isBlank()) {
            order.setPickupCode(nextPickupCode(order.getCounterId()));
        }
        orderMapper.updateById(order);
        requireSuccess(pickupServiceClient.enqueue(new PickupEnqueueRequest(
                order.getId(), order.getPickupCode(), order.getUserId(), order.getCounterId())));
        return toVO(order);
    }

    private String nextPickupCode(String counterId) {
        String seqKey = "pickup:code:seq:" + counterId;
        Long seq = Objects.requireNonNull(stringRedisTemplate.opsForValue().increment(seqKey));
        return String.format("%s%06d", counterId, seq % 1000000);
    }

    @Transactional
    public OrderVO cancelOrder(Long orderId, String reason) {
        return cancelOrder(orderId, reason, null, "admin", null);
    }

    @Transactional
    public OrderVO cancelOrder(Long orderId, String reason, Long userId) {
        return cancelOrder(orderId, reason, userId, userId == null ? "admin" : null, null);
    }

    @Transactional
    public OrderVO cancelOrder(Long orderId, String reason, Long userId, String role, Long merchantId) {
        Order order = lockOrder(orderId);
        if ("merchant".equalsIgnoreCase(role)) {
            if (merchantId == null) throw new BusinessException(ResultCode.GATEWAY_AUTH_FAILED);
            requireMerchant(order, merchantId);
        } else if (!"admin".equalsIgnoreCase(role) && (userId == null || !Objects.equals(order.getUserId(), userId))) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        if (Order.STATUS_CANCELLED.equals(order.getStatus()) || "CANCELED".equals(order.getStatus())) {
            return toVO(order);
        }
        close(order, "cancel", reason);
        return toVO(order);
    }

    @Transactional
    public void markPickedUp(Long orderId) {
        Order order = lockOrder(orderId);
        markPickedUp(order, order.getPickupCode(), null);
    }

    @Transactional
    public void markPickedUp(Long orderId, String pickupCode, Long merchantId) {
        Order order = lockOrder(orderId);
        requireMerchant(order, merchantId);
        markPickedUp(order, pickupCode, merchantId);
    }

    private void markPickedUp(Order order, String pickupCode, Long merchantId) {
        if (!Objects.equals(order.getPickupCode(), pickupCode)) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        if (Order.STATUS_COMPLETED.equals(order.getStatus()) || "PICKED_UP".equals(order.getStatus())) {
            return;
        }
        order.setStatus(orderStateMachine.transition(order.getStatus(), "pickup"));
        order.setPickedAt(LocalDateTime.now(clock));
        orderMapper.updateById(order);
    }

    public OrderVO getPickupOrder(String pickupCode, Long merchantId) {
        Order order = requireOrder(orderMapper.findByPickupCode(pickupCode));
        requireMerchant(order, merchantId);
        return toVO(order, orderItems(order.getId()));
    }

    @Transactional
    public OrderVO pickupOrder(String pickupCode, Long merchantId) {
        Order order = requireOrder(orderMapper.lockByPickupCode(pickupCode));
        requireMerchant(order, merchantId);
        if (!Order.STATUS_COMPLETED.equals(order.getStatus())) {
            order.setStatus(orderStateMachine.transition(order.getStatus(), "pickup"));
            order.setPickedAt(LocalDateTime.now(clock));
            orderMapper.updateById(order);
        }
        afterCommit(() -> requireSuccess(pickupServiceClient.removePickup(
                order.getCounterId(), order.getId(), order.getPickupCode())));
        return toVO(order, orderItems(order.getId()));
    }

    @Transactional
    public void timeoutCancel(Long orderId) {
        Order order = orderMapper.lockById(orderId);
        if (order != null && isExpired(order)
                && (Order.STATUS_CREATED.equals(order.getStatus()) || "PLACED".equals(order.getStatus()))) {
            close(order, "timeout", "超时自动关闭");
        }
    }

    private boolean isExpired(Order order) {
        return !order.getPlacedAt().plus(PAYMENT_WINDOW).isAfter(LocalDateTime.now(clock));
    }

    private void close(Order order, String event, String reason) {
        order.setStatus(orderStateMachine.transition(order.getStatus(), event));
        order.setCanceledAt(LocalDateTime.now(clock));
        order.setCancelReason(reason);
        order.setRefundedCents(order.getPaidCents());
        order.setPickupCode(null);
        if (order.getPickupWindow() != null
                && orderMapper.releasePickupWindow(order.getMerchantId(), order.getPlacedAt().toLocalDate(),
                order.getPickupWindow()) != 1) {
            throw new IllegalStateException("Could not release pickup window for order " + order.getId());
        }
        List<StockDeductRequest.StockItem> stockItems = orderItems(order.getId()).stream()
                .map(item -> new StockDeductRequest.StockItem(item.getDishId(), item.getQuantity()))
                .toList();
        requireSuccess(menuServiceClient.restore(stockRequest(order, stockItems)));
        orderMapper.updateById(order);
        orderMapper.clearPickupCode(order.getId());
        afterCommit(() -> requireSuccess(pickupServiceClient.removePreparation(order.getCounterId(), order.getId())));
    }

    private StockDeductRequest stockRequest(Order order, List<StockDeductRequest.StockItem> items) {
        var request = new StockDeductRequest();
        request.setOrderId(order.getId());
        request.setBusinessDate(order.getPlacedAt().toLocalDate().toString());
        request.setItems(items);
        return request;
    }

    private void notifyPreparation(Order order) {
        var items = orderItems(order.getId());
        afterCommit(() -> {
            int workSeconds = 0;
            for (var item : items) {
                var result = menuDishClient.getDish(item.getDishId());
                Integer estimate = result != null && result.getData() != null
                        ? result.getData().getAveragePrepSeconds() : null;
                workSeconds = Math.max(workSeconds, (estimate == null ? 120 : estimate) * item.getQuantity());
            }
            requireSuccess(pickupServiceClient.addPreparation(order.getCounterId(), order.getId(), Math.max(1, workSeconds)));
        });
    }

    private void afterCommit(Runnable action) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    action.run();
                } catch (RuntimeException e) {
                    log.error("Pickup ETA update failed", e);
                }
            }
        });
    }

    private Order lockOrder(Long orderId) {
        return requireOrder(orderMapper.lockById(orderId));
    }

    private void requireMerchant(Order order, Long merchantId) {
        if (merchantId != null && !Objects.equals(order.getMerchantId(), merchantId)) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
    }

    private Order requireOrder(Order order) {
        if (order == null) {
            throw new BusinessException(ResultCode.ORDER_NOT_FOUND);
        }
        return order;
    }

    private List<OrderItem> orderItems(Long orderId) {
        return orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>().eq(OrderItem::getOrderId, orderId));
    }

    private void requireSuccess(Result<?> result) {
        if (result == null || result.getCode() != 0) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
    }

    private <T> T requireData(Result<T> result, ResultCode error) {
        if (result == null || result.getData() == null) {
            throw new BusinessException(error);
        }
        return result.getData();
    }

    public OrderVO getOrderDetail(Long orderId) {
        return toVO(requireOrder(orderMapper.selectById(orderId)), orderItems(orderId));
    }

    @Transactional
    public PickupWindowsVO getPickupWindows(Long merchantId) {
        var menu = menuDailyClient.getTodayMenu(merchantId);
        if (menu == null || menu.getData() == null) {
            throw new BusinessException(ResultCode.MENU_MERCHANT_NOT_FOUND, "该窗口今日尚未发布菜单");
        }

        var dailyMenu = menu.getData();
        var slots = new ArrayList<PickupWindowsVO.Slot>();
        if (dailyMenu.getSellStart() != null && dailyMenu.getSellEnd() != null) {
            int start = dailyMenu.getSellStart().toSecondOfDay();
            int end = dailyMenu.getSellEnd().toSecondOfDay();
            int roundedStart = ((start + PICKUP_WINDOW_MINUTES * 60 - 1) / (PICKUP_WINDOW_MINUTES * 60))
                    * (PICKUP_WINDOW_MINUTES * 60);
            for (int slotStart = roundedStart; slotStart + PICKUP_WINDOW_MINUTES * 60 <= end;
                 slotStart += PICKUP_WINDOW_MINUTES * 60) {
                LocalTime from = LocalTime.ofSecondOfDay(slotStart);
                LocalTime to = from.plusMinutes(PICKUP_WINDOW_MINUTES);
                if (!to.isAfter(LocalTime.now(clock))) continue;
                String fromText = from.format(PICKUP_TIME);
                String toText = to.format(PICKUP_TIME);
                String value = fromText + "-" + toText;
                LocalDate businessDate = dailyMenu.getBizDate() == null ? LocalDate.now(clock) : dailyMenu.getBizDate();
                orderMapper.ensurePickupWindowCapacity(merchantId, businessDate, value, PICKUP_WINDOW_CAPACITY);
                var capacity = orderMapper.findPickupWindowCapacity(merchantId, businessDate, value);
                int maxCapacity = capacity == null ? PICKUP_WINDOW_CAPACITY : capacity.capacity();
                int reserved = capacity == null ? 0 : capacity.reservedCount();
                int remaining = Math.max(0, maxCapacity - reserved);
                slots.add(new PickupWindowsVO.Slot(fromText, toText, fromText + "–" + toText,
                        value, remaining, maxCapacity));
            }
        }
        return new PickupWindowsVO(dailyMenu.getBizDate() == null ? LocalDate.now(clock) : dailyMenu.getBizDate(), slots);
    }

    @Transactional
    public PickupWindowsVO updatePickupWindowCapacity(Long merchantId, String pickupWindow, int capacity) {
        LocalDate businessDate = LocalDate.now(clock);
        boolean isCurrentSlot = getPickupWindows(merchantId).getSlots().stream()
                .anyMatch(slot -> slot.getValue().equals(pickupWindow));
        if (!isCurrentSlot) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "取餐时段不可用");
        }
        orderMapper.ensurePickupWindowCapacity(merchantId, businessDate, pickupWindow, PICKUP_WINDOW_CAPACITY);
        orderMapper.updatePickupWindowCapacity(merchantId, businessDate, pickupWindow, capacity);
        var updated = orderMapper.findPickupWindowCapacity(merchantId, businessDate, pickupWindow);
        if (updated == null || updated.capacity() != capacity) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "新容量不能低于已预约数量");
        }
        return getPickupWindows(merchantId);
    }

    @Transactional
    public OrderVO substituteOrderItem(Long orderId, Long merchantId, SubstituteOrderItemRequest request) {
        Order order = lockOrder(orderId);
        requireMerchant(order, merchantId);
        if (!Order.STATUS_PAID.equals(order.getStatus()) && !Order.STATUS_PREPARING.equals(order.getStatus())) {
            throw new BusinessException(ResultCode.ORDER_STATUS_ILLEGAL, "订单已不能更换菜品");
        }

        List<OrderItem> items = orderItems(orderId);
        OrderItem item = items.stream().filter(entry -> Objects.equals(entry.getDishId(), request.getDishId()))
                .findFirst().orElseThrow(() -> new BusinessException(ResultCode.MENU_DISH_NOT_FOUND));
        var substitute = requireData(menuDishClient.getDish(request.getSubstituteDishId()), ResultCode.MENU_DISH_NOT_FOUND);
        if (!Objects.equals(substitute.getMerchantId(), order.getMerchantId())
                || !Integer.valueOf(1).equals(substitute.getOnShelf())) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }

        var currentItems = items.stream().map(entry -> new StockDeductRequest.StockItem(entry.getDishId(), entry.getQuantity())).toList();
        var replacementItems = new TreeMap<Long, Integer>();
        for (OrderItem entry : items) {
            Long dishId = Objects.equals(entry.getId(), item.getId()) ? substitute.getId() : entry.getDishId();
            replacementItems.merge(dishId, entry.getQuantity(), Math::addExact);
        }
        var replacement = new StockReplaceRequest();
        replacement.setOrderId(orderId);
        replacement.setBusinessDate(order.getPlacedAt().toLocalDate().toString());
        replacement.setCurrentItems(currentItems);
        replacement.setReplacementItems(replacementItems.entrySet().stream()
                .map(entry -> new StockDeductRequest.StockItem(entry.getKey(), entry.getValue())).toList());
        Result<Boolean> stockChanged = menuServiceClient.replace(replacement);
        if (stockChanged == null || stockChanged.getCode() != 0) {
            throw new BusinessException(ResultCode.GATEWAY_SERVICE_UNAVAILABLE);
        }
        if (!Boolean.TRUE.equals(stockChanged.getData())) {
            throw new BusinessException(ResultCode.MENU_STOCK_INSUFFICIENT);
        }

        item.setDishId(substitute.getId());
        item.setDishNameSnapshot(substitute.getName());
        item.setIngredientsSnapshot(substitute.getIngredients());
        item.setAllergensSnapshot(substitute.getAllergens());
        item.setDietaryTagsSnapshot(substitute.getDietaryTags());
        item.setAllergenInfoProvidedSnapshot(Boolean.TRUE.equals(substitute.getAllergenInfoProvided()));
        orderItemMapper.updateById(item);
        return toVO(order, items);
    }

    public Page<OrderVO> listOrders(Long userId, int page, int size) {
        return listOrders(userId, null, page, size);
    }

    public Page<OrderVO> listOrders(Long userId, Long merchantId, int page, int size) {
        return listOrders(userId, merchantId, page, size, null, null, null);
    }

    public Page<OrderVO> listOrders(Long userId, Long merchantId, int page, int size,
                                    String status, LocalDate startDate, LocalDate endDate) {
        if (startDate != null && endDate != null && startDate.isAfter(endDate)) {
            throw new BusinessException(-1, "下单开始日期不能晚于结束日期");
        }
        var statuses = matchingStatuses(status);
        var filters = new LambdaQueryWrapper<Order>()
                .eq(userId != null, Order::getUserId, userId)
                .eq(merchantId != null, Order::getMerchantId, merchantId)
                .in(!statuses.isEmpty(), Order::getStatus, statuses);
        if (startDate != null) filters.ge(Order::getPlacedAt, startDate.atStartOfDay());
        if (endDate != null) filters.lt(Order::getPlacedAt, endDate.plusDays(1).atStartOfDay());
        filters.orderByDesc(Order::getPlacedAt).orderByDesc(Order::getId);
        Page<Order> result = orderMapper.selectPage(new Page<>(page, Math.min(size, 100)), filters);
        Page<OrderVO> response = new Page<>(result.getCurrent(), result.getSize(), result.getTotal());
        response.setRecords(result.getRecords().stream().map(order -> toVO(order, orderItems(order.getId()))).toList());
        return response;
    }

    private static List<String> matchingStatuses(String status) {
        String selected = status == null ? "ALL" : status.strip().toUpperCase(Locale.ROOT);
        List<String> canonical = switch (selected) {
            case "ALL" -> List.of();
            case "ACTIVE" -> List.of(Order.STATUS_CREATED, Order.STATUS_PAID, Order.STATUS_PREPARING,
                    Order.STATUS_READY_FOR_PICKUP);
            case "CLOSED" -> List.of(Order.STATUS_CANCELLED, Order.STATUS_TIMEOUT_CLOSED);
            case Order.STATUS_CREATED, Order.STATUS_PAID, Order.STATUS_PREPARING, Order.STATUS_READY_FOR_PICKUP,
                    Order.STATUS_COMPLETED, Order.STATUS_CANCELLED, Order.STATUS_TIMEOUT_CLOSED -> List.of(selected);
            default -> throw new BusinessException(-1, "不支持的订单筛选状态");
        };
        var values = new ArrayList<>(canonical);
        LEGACY_STATUSES.forEach((legacy, current) -> {
            if (canonical.contains(current)) values.add(legacy);
        });
        return values;
    }

    public List<PickupBoardEntryVO> getPickupBoard(String counterId, String pickupWindow) {
        var query = new LambdaQueryWrapper<Order>()
                .eq(Order::getCounterId, counterId)
                .in(Order::getStatus, Order.STATUS_READY_FOR_PICKUP, "WAITING_PICKUP")
                .isNotNull(Order::getPickupCode)
                .eq(pickupWindow != null && !pickupWindow.isBlank(), Order::getPickupWindow, pickupWindow)
                .orderByAsc(Order::getReadyAt)
                .orderByAsc(Order::getId);
        return orderMapper.selectList(query).stream().map(order -> {
            var entry = new PickupBoardEntryVO();
            entry.setCounterId(order.getCounterId());
            entry.setPickupWindow(order.getPickupWindow());
            entry.setPickupCode(order.getPickupCode());
            entry.setReadyAt(order.getReadyAt());
            return entry;
        }).toList();
    }

    private OrderVO toVO(Order order) {
        return toVO(order, null);
    }

    private OrderVO toVO(Order order, List<OrderItem> items) {
        var result = new OrderVO();
        BeanUtil.copyProperties(order, result);
        result.setStatus(LEGACY_STATUSES.getOrDefault(order.getStatus(), order.getStatus()));
        if (items != null) {
            result.setItems(items.stream().map(item -> {
                var itemVO = new OrderVO.OrderItemVO();
                BeanUtil.copyProperties(item, itemVO);
                itemVO.setId(item.getId());
                return itemVO;
            }).toList());
        }
        return result;
    }
}
