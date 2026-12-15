package com.canteen.order.controller;

import com.canteen.common.result.Result;
import com.canteen.order.dto.OrderVO;
import com.canteen.order.dto.PickupBoardEntryVO;
import com.canteen.order.dto.PlaceOrderRequest;
import com.canteen.order.mapper.DishReviewMapper;
import com.canteen.order.mapper.GroupCartItemMapper;
import com.canteen.order.mapper.GroupCartMapper;
import com.canteen.order.mapper.GroupCartMemberMapper;
import com.canteen.order.mapper.OrderItemMapper;
import com.canteen.order.mapper.OrderMapper;
import com.canteen.order.reorder.OrderAgainService;
import com.canteen.order.reorder.OrderAgainVO;
import com.canteen.order.service.OrderService;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.util.List;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(OrderController.class)
class OrderControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockBean
    private OrderService orderService;

    @MockBean
    private OrderAgainService orderAgainService;

    // Prevent MyBatis @MapperScan, RedissonConfig, RedisConfig from failing context load
    @MockBean
    private OrderMapper orderMapper;

    @MockBean
    private OrderItemMapper orderItemMapper;

    @MockBean
    private DishReviewMapper dishReviewMapper;

    @MockBean
    private GroupCartMapper groupCartMapper;

    @MockBean
    private GroupCartMemberMapper groupCartMemberMapper;

    @MockBean
    private GroupCartItemMapper groupCartItemMapper;

    @MockBean
    private RedissonClient redissonClient;

    @MockBean
    private RedisConnectionFactory redisConnectionFactory;

    @Test
    @DisplayName("POST /orders - 下单成功")
    void testPlaceOrder() throws Exception {
        OrderVO vo = new OrderVO();
        vo.setId(1L);
        vo.setStatus("PLACED");
        vo.setUserId(1L);
        vo.setTotalCents(2400);
        when(orderService.placeOrder(anyLong(), any(PlaceOrderRequest.class), any())).thenReturn(vo);

        PlaceOrderRequest req = new PlaceOrderRequest();
        req.setMerchantId(1L);
        req.setPickupWindow("11:00-11:30");
        PlaceOrderRequest.OrderItemDTO item = new PlaceOrderRequest.OrderItemDTO();
        item.setDishId(1L);
        item.setQuantity(2);
        req.setItems(List.of(item));

        mockMvc.perform(post("/orders")
                        .header("X-User-Id", "1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.id").value(1))
                .andExpect(jsonPath("$.data.status").value("PLACED"));
    }

    @Test
    @DisplayName("GET /orders/{id} - 获取订单详情")
    void testGetOrder() throws Exception {
        OrderVO vo = new OrderVO();
        vo.setId(1L);
        vo.setStatus("CREATED");
        vo.setUserId(1L);
        when(orderService.getOrderDetail(1L)).thenReturn(vo);

        mockMvc.perform(get("/orders/1").header("X-User-Id", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.id").value(1));
    }

    @Test
    @DisplayName("PUT /orders/{id}/accept - 商家接单")
    void testAcceptOrder() throws Exception {
        OrderVO vo = new OrderVO();
        vo.setId(1L);
        vo.setStatus("PREPARING");
        when(orderService.acceptOrder(1L, 1L)).thenReturn(vo);

        mockMvc.perform(put("/orders/1/accept").header("X-User-Role", "merchant").header("X-Merchant-Id", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PREPARING"));
    }

    @Test
    @DisplayName("PUT /orders/{id}/cancel - 取消订单")
    void testCancelOrder() throws Exception {
        OrderVO vo = new OrderVO();
        vo.setId(1L);
        vo.setStatus("CANCELED");
        when(orderService.cancelOrder(eq(1L), anyString(), eq(1L), isNull(), isNull())).thenReturn(vo);

        mockMvc.perform(put("/orders/1/cancel")
                        .header("X-User-Id", "1").param("reason", "不想要了"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("CANCELED"));
    }

    @Test
    @DisplayName("GET /orders - 订单列表")
    void testListOrders() throws Exception {
        Page<OrderVO> page = new Page<>(1, 20, 1);
        page.setRecords(List.of());
        when(orderService.listOrders(1L, null, 1, 20, "ACTIVE",
                LocalDate.of(2026, 2, 1), LocalDate.of(2026, 2, 28))).thenReturn(page);

        mockMvc.perform(get("/orders")
                        .header("X-User-Id", "1")
                        .param("page", "1")
                        .param("size", "20")
                        .param("status", "ACTIVE")
                        .param("startDate", "2026-02-01")
                        .param("endDate", "2026-02-28"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0));
        verify(orderService).listOrders(1L, null, 1, 20, "ACTIVE",
                LocalDate.of(2026, 2, 1), LocalDate.of(2026, 2, 28));
    }

    @Test
    void invalidOrderDateReturnsBusinessParameterError() throws Exception {
        mockMvc.perform(get("/orders")
                        .header("X-User-Id", "1")
                        .param("startDate", "2026-02-30"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(-1));
        verifyNoInteractions(orderService);
    }

    @Test
    @DisplayName("GET /orders/{id}/again - 返回复购确认所需的价格和库存状态")
    void orderAgainPreviewReceivesAuthenticatedUser() throws Exception {
        LocalDate targetDate = LocalDate.of(2026, 12, 20);
        String pickupWindow = "11:30-12:00";
        OrderAgainVO.Item item = new OrderAgainVO.Item();
        item.setDishId(7L);
        item.setDishName("白切鸡");
        item.setOriginalPriceCents(1800);
        item.setCurrentPriceCents(2200);
        item.setPriceChanged(true);
        item.setAvailabilityStatus("AVAILABLE");
        item.setOriginalQuantity(2);
        item.setSelectedQuantity(2);
        OrderAgainVO preview = new OrderAgainVO();
        preview.setSourceOrderId(91L);
        preview.setMerchantId(2L);
        preview.setDate(targetDate);
        preview.setPickupWindow(pickupWindow);
        preview.setItems(List.of(item));
        when(orderAgainService.previewOrderAgain(42L, 91L, targetDate, pickupWindow)).thenReturn(preview);

        mockMvc.perform(get("/orders/91/again")
                        .header("X-User-Id", "42")
                        .param("date", targetDate.toString())
                        .param("pickupWindow", pickupWindow))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sourceOrderId").value(91))
                .andExpect(jsonPath("$.data.merchantId").value(2))
                .andExpect(jsonPath("$.data.date").value("2026-12-20"))
                .andExpect(jsonPath("$.data.pickupWindow").value(pickupWindow))
                .andExpect(jsonPath("$.data.items[0].originalPriceCents").value(1800))
                .andExpect(jsonPath("$.data.items[0].currentPriceCents").value(2200))
                .andExpect(jsonPath("$.data.items[0].priceChanged").value(true))
                .andExpect(jsonPath("$.data.items[0].availabilityStatus").value("AVAILABLE"));

        verify(orderAgainService).previewOrderAgain(42L, 91L, targetDate, pickupWindow);
    }

    @Test
    void orderAgainPreviewRequiresTargetDateAndPickupWindow() throws Exception {
        mockMvc.perform(get("/orders/91/again")
                        .header("X-User-Id", "42")
                        .param("date", "2026-12-20"))
                .andExpect(status().isBadRequest());

        mockMvc.perform(get("/orders/91/again")
                        .header("X-User-Id", "42")
                        .param("pickupWindow", "11:30-12:00"))
                .andExpect(status().isBadRequest());

        verifyNoInteractions(orderAgainService);
    }

    @Test
    void merchantQueueIsScopedToAuthenticatedMerchant() throws Exception {
        Page<OrderVO> page = new Page<>(1, 20, 0);
        page.setRecords(List.of());
        when(orderService.listOrders(null, 1L, 1, 20, null, null, null)).thenReturn(page);

        mockMvc.perform(get("/orders")
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0));
        verify(orderService).listOrders(null, 1L, 1, 20, null, null, null);
    }

    @Test
    void merchantCannotRequestAnotherMerchantsQueue() throws Exception {
        mockMvc.perform(get("/orders")
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "1")
                        .param("merchantId", "2"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));
        verifyNoInteractions(orderService);
    }

    @Test
    void merchantPickupCodeEndpointsRequireMerchantRoleAndForwardMerchantId() throws Exception {
        OrderVO ready = new OrderVO();
        ready.setId(42L);
        ready.setMerchantId(7L);
        ready.setStatus("READY_FOR_PICKUP");
        ready.setPickupCode("C01000042");
        when(orderService.getPickupOrder("C01000042", 7L)).thenReturn(ready);

        mockMvc.perform(get("/orders/pickup-code/C01000042")
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(42))
                .andExpect(jsonPath("$.data.status").value("READY_FOR_PICKUP"))
                .andExpect(jsonPath("$.data.pickupCode").value("C01000042"));

        OrderVO completed = new OrderVO();
        completed.setId(42L);
        completed.setStatus("COMPLETED");
        when(orderService.pickupOrder("C01000042", 7L)).thenReturn(completed);

        mockMvc.perform(put("/orders/pickup-code/C01000042/pickup")
                        .header("X-User-Role", "merchant")
                        .header("X-Merchant-Id", "7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("COMPLETED"));

        mockMvc.perform(put("/orders/pickup-code/C01000042/pickup")
                        .header("X-User-Role", "student")
                        .header("X-Merchant-Id", "7"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(50002));

        verify(orderService).getPickupOrder("C01000042", 7L);
        verify(orderService).pickupOrder("C01000042", 7L);
    }

    @Test
    void publicPickupBoardReturnsOnlyPickupDisplayFields() throws Exception {
        PickupBoardEntryVO entry = new PickupBoardEntryVO();
        entry.setCounterId("C01");
        entry.setPickupWindow("11:30-12:00");
        entry.setPickupCode("C01000042");
        entry.setReadyAt(java.time.LocalDateTime.parse("2026-12-08T11:25:00"));
        when(orderService.getPickupBoard("C01", "11:30-12:00")).thenReturn(List.of(entry));

        mockMvc.perform(get("/orders/pickup-board")
                        .param("counterId", "C01")
                        .param("pickupWindow", "11:30-12:00"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].counterId").value("C01"))
                .andExpect(jsonPath("$.data[0].pickupWindow").value("11:30-12:00"))
                .andExpect(jsonPath("$.data[0].pickupCode").value("C01000042"))
                .andExpect(jsonPath("$.data[0].readyAt").value("2026-12-08T11:25:00"))
                .andExpect(jsonPath("$.data[0].orderId").doesNotExist())
                .andExpect(jsonPath("$.data[0].userId").doesNotExist())
                .andExpect(jsonPath("$.data[0].items").doesNotExist());
    }
}
