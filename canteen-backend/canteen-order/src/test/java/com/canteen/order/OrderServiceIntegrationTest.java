package com.canteen.order;

import com.canteen.common.result.Result;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.order.dto.OrderVO;
import com.canteen.order.dto.PlaceOrderRequest;
import com.canteen.order.dto.StockDeductRequest;
import com.canteen.order.dto.StockReplaceRequest;
import com.canteen.order.entity.Order;
import com.canteen.order.feign.MenuDishClient;
import com.canteen.order.feign.MenuInventoryClient;
import com.canteen.order.feign.MenuDailyClient;
import com.canteen.order.feign.MenuMerchantClient;
import com.canteen.order.feign.MenuServiceClient;
import com.canteen.order.feign.PickupServiceClient;
import com.canteen.order.mapper.OrderMapper;
import com.canteen.order.service.OrderService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.cloud.stream.function.StreamBridge;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("test")
@Import(OrderServiceIntegrationTest.FixedClockConfiguration.class)
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:h2:mem:testdb;MODE=MySQL;DB_CLOSE_DELAY=-1;DATABASE_TO_UPPER=false",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.sql.init.mode=always",
        "spring.sql.init.schema-locations=classpath:schema-order-test.sql",
        "spring.cloud.nacos.discovery.enabled=false",
        "spring.cloud.nacos.config.enabled=false",
        "spring.cloud.sentinel.enabled=false",
        "spring.cloud.stream.enabled=false",
        "spring.autoconfigure.exclude=org.springframework.boot.autoconfigure.data.redis.RedisAutoConfiguration,org.redisson.spring.starter.RedissonAutoConfigurationV2",
        "jwt.secret=test-secret-key-must-be-at-least-256-bits-long-for-jjwt-token-provider",
        "jwt.access-token-expiration=900000",
        "jwt.refresh-token-expiration=604800000",
        "internal.token=test-internal-token"
})
@Sql(scripts = "classpath:schema-order-test.sql", executionPhase = Sql.ExecutionPhase.BEFORE_TEST_CLASS)
class OrderServiceIntegrationTest {

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClockConfiguration {
        @Bean
        @Primary
        Clock fixedOrderClock() {
            ZoneId zone = ZoneId.of("Asia/Shanghai");
            return Clock.fixed(LocalDate.now(zone).atTime(9, 15).atZone(zone).toInstant(), zone);
        }
    }

    private static final LocalTime PICKUP_START = LocalTime.of(10, 0);
    private static final String PICKUP_START_TEXT = PICKUP_START.format(DateTimeFormatter.ofPattern("HH:mm"));
    private static final String PICKUP_END_TEXT = PICKUP_START.plusMinutes(30).format(DateTimeFormatter.ofPattern("HH:mm"));
    private static final String PICKUP_WINDOW = PICKUP_START_TEXT + "-" + PICKUP_END_TEXT;

    @Autowired
    private OrderService orderService;

    @Autowired
    private Clock clock;

    @Autowired
    private OrderMapper orderMapper;

    @MockBean
    private MenuDishClient menuDishClient;

    @MockBean
    private MenuInventoryClient menuInventoryClient;

    @MockBean
    private MenuDailyClient menuDailyClient;

    @MockBean
    private MenuServiceClient menuServiceClient;

    @MockBean
    private MenuMerchantClient menuMerchantClient;

    @MockBean
    private PickupServiceClient pickupServiceClient;

    @MockBean
    private StreamBridge streamBridge;

    @MockBean
    private StringRedisTemplate stringRedisTemplate;

    @MockBean
    private ValueOperations<String, String> valueOperations;

    @MockBean
    private RedissonClient redissonClient;

    @MockBean
    private org.springframework.data.redis.connection.RedisConnectionFactory redisConnectionFactory;

    @BeforeEach
    void setUpRedisMock() {
        lenient().when(stringRedisTemplate.opsForValue()).thenReturn(valueOperations);
        // Default: idempotency key set succeeds (return true)
        lenient().when(valueOperations.setIfAbsent(anyString(), anyString(), anyLong(), any()))
                .thenReturn(true);
        // Default: pickup code generation returns 1
        lenient().when(valueOperations.increment(anyString())).thenReturn(1L);
        MenuDailyClient.DailyMenuInfo menu = new MenuDailyClient.DailyMenuInfo();
        menu.setBizDate(LocalDate.now(clock));
        menu.setSellStart(PICKUP_START);
        menu.setSellEnd(PICKUP_START.plusHours(1));
        lenient().when(menuDailyClient.getTodayMenu(anyLong())).thenReturn(Result.success(menu));
        MenuMerchantClient.WindowHoursStatus window = new MenuMerchantClient.WindowHoursStatus();
        window.setStatus("OPEN");
        window.setAcceptingOrders(true);
        lenient().when(menuMerchantClient.getWindowHours(anyLong())).thenReturn(Result.success(window));
        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(30);
        inventory.setSoldOut(false);
        inventory.setAvailable(true);
        inventory.setAvailabilityFrom(LocalTime.of(8, 0));
        inventory.setAvailabilityUntil(LocalTime.of(22, 0));
        lenient().when(menuInventoryClient.getInventory(anyLong())).thenReturn(Result.success(inventory));
    }

    @Test
    @DisplayName("集成: 订单列表在分页前按用户、商家、日期和状态筛选并稳定排序")
    @Transactional
    @Sql(statements = {
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'CREATED', 100, '2026-02-01 00:00:00')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'PLACED', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'PAID', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'PREPARING', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'WAITING_PICKUP', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'CANCELLED', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'CANCELED', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'TIMEOUT_CLOSED', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'PICKED_UP', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (56, 77, 'C77', 'CREATED', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 78, 'C78', 'CREATED', 100, '2026-02-01 23:59:59.999')",
            "INSERT INTO orders (user_id, merchant_id, counter_id, status, total_cents, placed_at) VALUES (55, 77, 'C77', 'CREATED', 100, '2026-02-02 00:00:00')"
    })
    void listOrdersFiltersBeforePaginationAndIncludesDateBoundaries() {
        LocalDate day = LocalDate.of(2026, 2, 1);

        var firstActivePage = orderService.listOrders(55L, 77L, 1, 2, " active ", day, day);
        assertThat(firstActivePage.getTotal()).isEqualTo(5);
        assertThat(firstActivePage.getRecords()).extracting(OrderVO::getStatus)
                .containsExactly("READY_FOR_PICKUP", "PREPARING");

        var secondActivePage = orderService.listOrders(55L, 77L, 2, 2, "ACTIVE", day, day);
        assertThat(secondActivePage.getRecords()).extracting(OrderVO::getStatus)
                .containsExactly("PAID", "CREATED");
        var thirdActivePage = orderService.listOrders(55L, 77L, 3, 2, "ACTIVE", day, day);
        assertThat(thirdActivePage.getRecords()).extracting(OrderVO::getStatus).containsExactly("CREATED");

        var closed = orderService.listOrders(55L, 77L, 1, 20, "CLOSED", day, day);
        assertThat(closed.getTotal()).isEqualTo(3);
        assertThat(closed.getRecords()).extracting(OrderVO::getStatus)
                .containsExactly("TIMEOUT_CLOSED", "CANCELLED", "CANCELLED");

        var completed = orderService.listOrders(55L, 77L, 1, 20, "COMPLETED", day, day);
        assertThat(completed.getTotal()).isEqualTo(1);
        assertThat(completed.getRecords()).extracting(OrderVO::getStatus).containsExactly("COMPLETED");
    }

    @Test
    void listOrdersRejectsInvalidRangeAndStatus() {
        LocalDate start = LocalDate.of(2026, 2, 2);
        LocalDate end = LocalDate.of(2026, 2, 1);

        var invalidRange = assertThrows(com.canteen.common.exception.BusinessException.class,
                () -> orderService.listOrders(55L, null, 1, 20, null, start, end));
        assertThat(invalidRange.getCode()).isEqualTo(-1);

        var invalidStatus = assertThrows(com.canteen.common.exception.BusinessException.class,
                () -> orderService.listOrders(55L, null, 1, 20, "UNKNOWN", null, null));
        assertThat(invalidStatus.getCode()).isEqualTo(-1);

        var blankStatus = assertThrows(com.canteen.common.exception.BusinessException.class,
                () -> orderService.listOrders(55L, null, 1, 20, " ", null, null));
        assertThat(blankStatus.getCode()).isEqualTo(-1);
    }

    private PlaceOrderRequest buildRequest() {
        PlaceOrderRequest req = new PlaceOrderRequest();
        req.setMerchantId(1L);
        req.setPickupWindow(PICKUP_WINDOW);
        PlaceOrderRequest.OrderItemDTO item = new PlaceOrderRequest.OrderItemDTO();
        item.setDishId(1L);
        item.setQuantity(2);
        item.setNote("少辣、不加葱");
        req.setItems(List.of(item));
        return req;
    }

    @Test
    @DisplayName("集成: 下单成功 → 状态 PLACED，订单落库")
    void placeOrderSuccess() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        dish.setIngredients("鸡肉,花生,辣椒");
        dish.setAllergens("花生");
        dish.setDietaryTags("高蛋白");
        dish.setAllergenInfoProvided(true);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));

        MenuMerchantClient.MerchantInfo merchant = new MenuMerchantClient.MerchantInfo();
        merchant.setId(1L);
        merchant.setCounterId("C01");
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(merchant));

        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO result = orderService.placeOrder(1L, buildRequest(), "itg-test-001");

        assertThat(result).isNotNull();
        assertThat(result.getStatus()).isEqualTo(Order.STATUS_CREATED);
        assertThat(result.getTotalCents()).isEqualTo(2400);
        assertThat(result.getPickupWindow()).isEqualTo(PICKUP_WINDOW);
        assertThat(result.getPickupCode()).isEqualTo("C01000001");
        assertThat(result.getUserId()).isEqualTo(1L);
        assertThat(result.getItems()).singleElement().satisfies(item -> {
            assertThat(item.getIngredientsSnapshot()).isEqualTo("鸡肉,花生,辣椒");
            assertThat(item.getAllergensSnapshot()).isEqualTo("花生");
            assertThat(item.getDietaryTagsSnapshot()).isEqualTo("高蛋白");
            assertThat(item.getAllergenInfoProvidedSnapshot()).isTrue();
            assertThat(item.getNote()).isEqualTo("少辣、不加葱");
        });
        assertThat(orderService.getOrderDetail(result.getId()).getItems()).singleElement().satisfies(item -> {
            assertThat(item.getAllergensSnapshot()).isEqualTo("花生");
            assertThat(item.getDietaryTagsSnapshot()).isEqualTo("高蛋白");
            assertThat(item.getAllergenInfoProvidedSnapshot()).isTrue();
            assertThat(item.getNote()).isEqualTo("少辣、不加葱");
        });

        Order dbOrder = orderMapper.selectById(result.getId());
        assertThat(dbOrder).isNotNull();
        assertThat(dbOrder.getStatus()).isEqualTo(Order.STATUS_CREATED);
    }

    @Test
    @DisplayName("集成: 已售罄菜品不能创建新订单")
    void soldOutDishCannotBeOrdered() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(0);
        inventory.setSoldOut(true);
        inventory.setAvailable(false);
        when(menuInventoryClient.getInventory(1L)).thenReturn(Result.success(inventory));

        assertThrows(com.canteen.common.exception.BusinessException.class, () ->
                orderService.placeOrder(999L, buildRequest(), "itg-sold-out-001"));
        assertThat(orderMapper.selectCount(new LambdaQueryWrapper<Order>().eq(Order::getUserId, 999L))).isZero();
    }

    @Test
    @DisplayName("集成: 重复幂等键 → 抛异常")
    void placeOrderDuplicate() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO original = orderService.placeOrder(1L, buildRequest(), "itg-dup-001");
        OrderVO replay = orderService.placeOrder(1L, buildRequest(), "itg-dup-001");
        assertThat(replay.getId()).isEqualTo(original.getId());
    }

    @Test
    @DisplayName("集成: 下单 → 接单 → 制作 → 完成（完整状态流转）")
    void fullStateFlow() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(pickupServiceClient.enqueue(any())).thenReturn(Result.success());
        when(pickupServiceClient.addPreparation(anyString(), anyLong(), anyInt())).thenReturn(Result.success());
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-flow-001");
        assertThat(placed.getStatus()).isEqualTo(Order.STATUS_CREATED);

        MenuMerchantClient.WindowHoursStatus paused = new MenuMerchantClient.WindowHoursStatus();
        paused.setStatus("PAUSED");
        paused.setAcceptingOrders(false);
        when(menuMerchantClient.getWindowHours(1L)).thenReturn(Result.success(paused));
        OrderVO replay = orderService.placeOrder(1L, buildRequest(), "itg-flow-001");
        assertThat(replay.getId()).isEqualTo(placed.getId());

        OrderVO paid = orderService.payOrder(placed.getId(), 1L);
        assertThat(paid.getStatus()).isEqualTo(Order.STATUS_PAID);

        OrderVO preparing = orderService.startPreparing(placed.getId());
        assertThat(preparing.getStatus()).isEqualTo(Order.STATUS_PREPARING);

        OrderVO ready = orderService.readyForPickup(placed.getId());
        assertThat(ready.getStatus()).isEqualTo(Order.STATUS_WAITING_PICKUP);
        assertThat(ready.getPickupCode()).isEqualTo(placed.getPickupCode());
        assertThat(orderService.getOrderDetail(placed.getId()).getStatus()).isEqualTo(Order.STATUS_READY_FOR_PICKUP);
        org.mockito.Mockito.verify(menuMerchantClient, org.mockito.Mockito.times(1)).getWindowHours(1L);
    }

    @Test
    @DisplayName("集成: 按取餐码仅所属商家可核销，取消订单不能领取")
    void pickupCodeIsScopedToMerchantAndCanceledCodeCannotBeUsed() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(menuServiceClient.restore(any())).thenReturn(Result.success());
        when(pickupServiceClient.enqueue(any())).thenReturn(Result.success());
        when(pickupServiceClient.addPreparation(anyString(), anyLong(), anyInt())).thenReturn(Result.success());
        when(pickupServiceClient.removePreparation(anyString(), anyLong())).thenReturn(Result.success());
        when(streamBridge.send(any(), any())).thenReturn(true);
        long firstSequence = 100_000 + Math.floorMod(System.nanoTime(), 800_000);
        when(valueOperations.increment("pickup:code:seq:C01")).thenReturn(firstSequence, firstSequence + 1);

        OrderVO placed = orderService.placeOrder(501L, buildRequest(), "pickup-code-ready-001");
        orderService.payOrder(placed.getId(), 501L);
        orderService.startPreparing(placed.getId(), 1L);
        OrderVO ready = orderService.readyForPickup(placed.getId(), 1L);
        assertThat(ready.getStatus()).isEqualTo(Order.STATUS_READY_FOR_PICKUP);

        assertThrows(com.canteen.common.exception.BusinessException.class,
                () -> orderService.pickupOrder(ready.getPickupCode(), 2L));
        assertThat(orderService.getOrderDetail(placed.getId()).getStatus()).isEqualTo(Order.STATUS_READY_FOR_PICKUP);
        assertThat(orderService.getPickupOrder(ready.getPickupCode(), 1L).getPickupCode())
                .isEqualTo(ready.getPickupCode());

        OrderVO pickedUp = orderService.pickupOrder(ready.getPickupCode(), 1L);
        assertThat(pickedUp.getStatus()).isEqualTo(Order.STATUS_COMPLETED);
        assertThat(orderService.getOrderDetail(placed.getId()).getStatus()).isEqualTo(Order.STATUS_COMPLETED);

        OrderVO canceled = orderService.placeOrder(502L, buildRequest(), "pickup-code-canceled-001");
        orderService.cancelOrder(canceled.getId(), "用户取消", 502L);
        assertThat(orderService.getOrderDetail(canceled.getId()).getPickupCode()).isNull();
        assertThrows(com.canteen.common.exception.BusinessException.class,
                () -> orderService.pickupOrder(canceled.getPickupCode(), 1L));
    }

    @Test
    @DisplayName("集成: 取餐屏只返回可取订单并支持窗口筛选")
    void pickupBoardShowsReadyOrdersOnlyAndFiltersByWindow() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        MenuMerchantClient.MerchantInfo merchant = new MenuMerchantClient.MerchantInfo();
        merchant.setId(77L);
        merchant.setCounterId("T09");
        when(menuMerchantClient.getMerchant(77L)).thenReturn(Result.success(merchant));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(menuServiceClient.restore(any())).thenReturn(Result.success());
        when(pickupServiceClient.enqueue(any())).thenReturn(Result.success());
        when(pickupServiceClient.addPreparation(anyString(), anyLong(), anyInt())).thenReturn(Result.success());
        when(valueOperations.increment(anyString())).thenReturn(1L, 2L, 3L);

        PlaceOrderRequest firstWindowRequest = buildRequest();
        firstWindowRequest.setMerchantId(77L);
        OrderVO firstWindowOrder = orderService.placeOrder(5001L, firstWindowRequest, "board-ready-one");
        orderService.payOrder(firstWindowOrder.getId(), 5001L);
        orderService.startPreparing(firstWindowOrder.getId());
        orderService.readyForPickup(firstWindowOrder.getId());

        PlaceOrderRequest secondWindowRequest = buildRequest();
        secondWindowRequest.setMerchantId(77L);
        secondWindowRequest.setPickupWindow(PICKUP_END_TEXT + "-11:00");
        OrderVO secondWindowOrder = orderService.placeOrder(5002L, secondWindowRequest, "board-ready-two");
        orderService.payOrder(secondWindowOrder.getId(), 5002L);
        orderService.startPreparing(secondWindowOrder.getId());
        orderService.readyForPickup(secondWindowOrder.getId());
        orderMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper<Order>()
                .eq(Order::getId, firstWindowOrder.getId())
                .set(Order::getStatus, "WAITING_PICKUP"));

        PlaceOrderRequest canceledRequest = buildRequest();
        canceledRequest.setMerchantId(77L);
        OrderVO canceledOrder = orderService.placeOrder(5003L, canceledRequest, "board-canceled");
        orderService.cancelOrder(canceledOrder.getId(), "用户取消");

        assertThat(orderService.getPickupBoard("T09", null))
                .extracting(com.canteen.order.dto.PickupBoardEntryVO::getPickupCode)
                .containsExactly(firstWindowOrder.getPickupCode(), secondWindowOrder.getPickupCode());
        assertThat(orderService.getPickupBoard("T09", PICKUP_WINDOW))
                .extracting(com.canteen.order.dto.PickupBoardEntryVO::getPickupCode)
                .containsExactly(firstWindowOrder.getPickupCode());

        orderService.markPickedUp(firstWindowOrder.getId());
        assertThat(orderService.getPickupBoard("T09", null))
                .extracting(com.canteen.order.dto.PickupBoardEntryVO::getPickupCode)
                .containsExactly(secondWindowOrder.getPickupCode());
        org.mockito.Mockito.verify(pickupServiceClient, org.mockito.Mockito.times(2)).enqueue(any());
    }

    @Test
    @DisplayName("集成: 取消订单 → 状态 CANCELED + 库存回滚")
    void cancelOrderRestoresStock() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(menuServiceClient.restore(any())).thenReturn(Result.success());
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-cancel-001");
        OrderVO canceled = orderService.cancelOrder(placed.getId(), "不想吃了");

        assertThat(canceled.getStatus()).isEqualTo(Order.STATUS_CANCELED);
        assertThat(canceled.getCancelReason()).isEqualTo("不想吃了");
    }

    @Test
    @DisplayName("集成: 查询订单详情")
    void getOrderDetail() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1500);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-detail-001");
        OrderVO detail = orderService.getOrderDetail(placed.getId());

        assertThat(detail.getItems()).isNotEmpty();
        assertThat(detail.getItems().get(0).getDishNameSnapshot()).isEqualTo("宫保鸡丁");
        assertThat(detail.getItems().get(0).getUnitPrice()).isEqualTo(1500);
    }

    @Test
    @DisplayName("集成: 今日菜单生成剩余容量并在下单后扣减")
    void pickupWindowAvailabilityReflectsOrders() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        var before = orderService.getPickupWindows(1L);
        assertThat(before.getSlots()).hasSize(2);
        assertThat(before.getSlots().get(0).getValue()).isEqualTo(PICKUP_WINDOW);
        int remainingBefore = before.getSlots().get(0).getRemaining();
        assertThat(remainingBefore).isGreaterThan(0);

        var placed = orderService.placeOrder(1L, buildRequest(), "itg-window-001");
        assertThat(placed.getTotalCents()).isEqualTo(2400);
        assertThat(orderService.getPickupWindows(1L).getSlots().get(0).getRemaining()).isEqualTo(remainingBefore - 1);
    }

    @Test
    @DisplayName("集成: 商家换菜时库存预留与订单快照同步更新")
    void substitutionReplacesReservedStockAndKeepsQuotedTotal() {
        MenuDishClient.DishInfo original = new MenuDishClient.DishInfo();
        original.setId(1L);
        original.setName("麻婆豆腐");
        original.setPriceCents(1200);
        original.setMerchantId(1L);
        original.setOnShelf(1);
        MenuDishClient.DishInfo substitute = new MenuDishClient.DishInfo();
        substitute.setId(2L);
        substitute.setName("回锅肉");
        substitute.setPriceCents(1800);
        substitute.setMerchantId(1L);
        substitute.setOnShelf(1);
        substitute.setIngredients("猪肉,青椒,蒜苗");
        substitute.setAllergens("大豆");
        substitute.setDietaryTags("无麸质");
        substitute.setAllergenInfoProvided(true);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(original));
        when(menuDishClient.getDish(2L)).thenReturn(Result.success(substitute));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(menuServiceClient.replace(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-substitute-001");
        orderService.payOrder(placed.getId(), 1L);
        var preparing = orderService.startPreparing(placed.getId());
        var request = new com.canteen.order.dto.SubstituteOrderItemRequest();
        request.setDishId(1L);
        request.setSubstituteDishId(2L);

        OrderVO updated = orderService.substituteOrderItem(placed.getId(), 1L, request);

        assertThat(preparing.getStatus()).isEqualTo(Order.STATUS_PREPARING);
        assertThat(updated.getTotalCents()).isEqualTo(2400);
        assertThat(updated.getItems()).singleElement().satisfies(item -> {
            assertThat(item.getDishId()).isEqualTo(2L);
            assertThat(item.getDishNameSnapshot()).isEqualTo("回锅肉");
            assertThat(item.getIngredientsSnapshot()).isEqualTo("猪肉,青椒,蒜苗");
            assertThat(item.getAllergensSnapshot()).isEqualTo("大豆");
            assertThat(item.getDietaryTagsSnapshot()).isEqualTo("无麸质");
            assertThat(item.getAllergenInfoProvidedSnapshot()).isTrue();
        });
        assertThat(orderService.getOrderDetail(placed.getId()).getItems()).singleElement().satisfies(item -> {
            assertThat(item.getDishId()).isEqualTo(2L);
            assertThat(item.getAllergensSnapshot()).isEqualTo("大豆");
            assertThat(item.getDietaryTagsSnapshot()).isEqualTo("无麸质");
            assertThat(item.getAllergenInfoProvidedSnapshot()).isTrue();
        });
        org.mockito.ArgumentCaptor<StockReplaceRequest> stockChange =
                org.mockito.ArgumentCaptor.forClass(StockReplaceRequest.class);
        org.mockito.Mockito.verify(menuServiceClient).replace(stockChange.capture());
        assertThat(stockChange.getValue().getCurrentItems()).containsExactly(new StockDeductRequest.StockItem(1L, 2));
        assertThat(stockChange.getValue().getReplacementItems()).containsExactly(new StockDeductRequest.StockItem(2L, 2));
    }

    @Test
    @Transactional
    @DisplayName("集成: 换菜时替代菜缺少过敏原信息会清除旧快照")
    void substitutionClearsPreviousDietarySnapshotsWhenReplacementOmitsThem() {
        MenuDishClient.DishInfo original = new MenuDishClient.DishInfo();
        original.setId(1L);
        original.setName("麻婆豆腐");
        original.setPriceCents(1200);
        original.setMerchantId(1L);
        original.setOnShelf(1);
        original.setIngredients("豆腐,牛肉");
        original.setAllergens("大豆");
        original.setDietaryTags("高蛋白");
        original.setAllergenInfoProvided(true);
        MenuDishClient.DishInfo substitute = new MenuDishClient.DishInfo();
        substitute.setId(2L);
        substitute.setName("清炒时蔬");
        substitute.setPriceCents(1800);
        substitute.setMerchantId(1L);
        substitute.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(original));
        when(menuDishClient.getDish(2L)).thenReturn(Result.success(substitute));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(menuServiceClient.replace(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-substitute-clear-001");
        orderService.payOrder(placed.getId(), 1L);
        orderService.startPreparing(placed.getId());
        var request = new com.canteen.order.dto.SubstituteOrderItemRequest();
        request.setDishId(1L);
        request.setSubstituteDishId(2L);

        OrderVO updated = orderService.substituteOrderItem(placed.getId(), 1L, request);

        assertThat(updated.getItems()).singleElement().satisfies(item -> {
            assertThat(item.getDishId()).isEqualTo(2L);
            assertThat(item.getDishNameSnapshot()).isEqualTo("清炒时蔬");
            assertThat(item.getIngredientsSnapshot()).isNull();
            assertThat(item.getAllergensSnapshot()).isNull();
            assertThat(item.getDietaryTagsSnapshot()).isNull();
            assertThat(item.getAllergenInfoProvidedSnapshot()).isFalse();
        });
        assertThat(orderService.getOrderDetail(placed.getId()).getItems()).singleElement().satisfies(item -> {
            assertThat(item.getDishId()).isEqualTo(2L);
            assertThat(item.getIngredientsSnapshot()).isNull();
            assertThat(item.getAllergensSnapshot()).isNull();
            assertThat(item.getDietaryTagsSnapshot()).isNull();
            assertThat(item.getAllergenInfoProvidedSnapshot()).isFalse();
        });
    }

    @Test
    @DisplayName("集成: 商家缺货取消释放窗口预约")
    void merchantCancellationReleasesPickupWindowReservation() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("麻婆豆腐");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(menuServiceClient.restore(any())).thenReturn(Result.success());
        when(streamBridge.send(any(), any())).thenReturn(true);

        int remainingBefore = orderService.getPickupWindows(1L).getSlots().get(0).getRemaining();
        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-merchant-cancel-001");
        OrderVO canceled = orderService.cancelOrder(placed.getId(), "缺货", 99L, "merchant", 1L);

        assertThat(canceled.getStatus()).isEqualTo(Order.STATUS_CANCELLED);
        assertThat(canceled.getCancelReason()).isEqualTo("缺货");
        assertThat(orderService.getPickupWindows(1L).getSlots().get(0).getRemaining()).isEqualTo(remainingBefore);
    }

    @Test
    @DisplayName("集成: PREPARING 状态不能取消")
    void cannotCancelPreparing() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(1L);
        dish.setName("宫保鸡丁");
        dish.setPriceCents(1200);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(1L)).thenReturn(Result.success(dish));
        when(menuMerchantClient.getMerchant(1L)).thenReturn(Result.success(buildMerchant()));
        when(menuServiceClient.deduct(any())).thenReturn(Result.success(true));
        when(streamBridge.send(any(), any())).thenReturn(true);

        OrderVO placed = orderService.placeOrder(1L, buildRequest(), "itg-nocancel-001");
        orderService.payOrder(placed.getId(), 1L);
        orderService.payOrder(placed.getId(), 1L);
        orderService.startPreparing(placed.getId());

        assertThrows(com.canteen.common.exception.BusinessException.class, () ->
                orderService.cancelOrder(placed.getId(), "来不及了"));
    }

    private MenuMerchantClient.MerchantInfo buildMerchant() {
        MenuMerchantClient.MerchantInfo m = new MenuMerchantClient.MerchantInfo();
        m.setId(1L);
        m.setCounterId("C01");
        return m;
    }
}
