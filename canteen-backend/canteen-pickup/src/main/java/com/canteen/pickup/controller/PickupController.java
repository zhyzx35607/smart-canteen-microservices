package com.canteen.pickup.controller;

import com.canteen.common.result.Result;
import com.canteen.pickup.dto.*;
import com.canteen.pickup.service.PickupQueueService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

@RestController
@RequiredArgsConstructor
public class PickupController {

    private final PickupQueueService pickupQueueService;

    @GetMapping("/queues/{counterId}/eta")
    public Result<java.util.List<PickupQueueService.EtaEntry>> getEta(@PathVariable String counterId) {
        return Result.success(pickupQueueService.getEta(counterId));
    }

    @GetMapping("/queues/{counterId}")
    public Result<QueueScreenVO> getScreenData(@PathVariable String counterId) {
        return Result.success(pickupQueueService.getScreenData(counterId));
    }

    @PostMapping("/queues/{counterId}/call")
    public Result<QueueEntry> call(@PathVariable String counterId) {
        return Result.success(pickupQueueService.call(counterId));
    }

    @PostMapping("/pickups/verify")
    public Result<Void> verify(@RequestHeader("X-User-Role") String role,
                               @RequestHeader(value = "X-Merchant-Id", required = false) Long merchantId,
                               @Valid @RequestBody VerifyRequest req) {
        if (!"merchant".equalsIgnoreCase(role) && !"admin".equalsIgnoreCase(role)) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
        }
        if ("merchant".equalsIgnoreCase(role) && merchantId == null) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED);
        }
        pickupQueueService.verify(req, merchantId);
        return Result.success();
    }
}
