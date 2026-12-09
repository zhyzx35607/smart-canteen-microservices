package com.canteen.menu.controller;

import com.canteen.common.result.Result;
import com.canteen.menu.dto.StockDeductRequest;
import com.canteen.menu.dto.StockReplaceRequest;
import com.canteen.menu.service.StockService;
import lombok.RequiredArgsConstructor;
import java.time.Clock;
import java.time.LocalDate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/stock")
@RequiredArgsConstructor
public class InternalStockController {

    private final StockService stockService;
    private final Clock clock;

    @Value("${internal.token}")
    private String internalToken;

    @GetMapping("/reconciliation")
    public Result<StockService.DailyStockReconciliation> reconcile(
            @RequestHeader("X-Internal-Token") String token,
            @RequestParam(required = false) LocalDate date) {
        validateInternalToken(token);
        return Result.success(stockService.reconcileStock(date == null ? LocalDate.now(clock) : date));
    }

    @GetMapping("/analysis/{merchantId}")
    public Result<StockService.MerchantStockAnalysis> analyze(
            @RequestHeader("X-Internal-Token") String token, @PathVariable Long merchantId,
            @RequestParam(required = false) LocalDate date) {
        validateInternalToken(token);
        return Result.success(stockService.analyzeMerchant(merchantId,
                date == null ? LocalDate.now(clock) : date));
    }

    @PostMapping("/deduct")
    public Result<Boolean> deduct(@RequestHeader("X-Internal-Token") String token,
                                  @RequestBody StockDeductRequest req) {
        validateInternalToken(token);
        boolean success = stockService.deduct(req);
        return Result.success(success);
    }

    @PostMapping("/replace")
    public Result<Boolean> replace(@RequestHeader("X-Internal-Token") String token,
                                   @RequestBody StockReplaceRequest req) {
        validateInternalToken(token);
        return Result.success(stockService.replace(req));
    }

    @PostMapping("/restore")
    public Result<Void> restore(@RequestHeader("X-Internal-Token") String token,
                                @RequestBody StockDeductRequest req) {
        validateInternalToken(token);
        stockService.restore(req);
        return Result.success();
    }

    private void validateInternalToken(String token) {
        if (!internalToken.equals(token)) {
            throw new com.canteen.common.exception.BusinessException(
                    com.canteen.common.result.ResultCode.GATEWAY_AUTH_FAILED, "内部接口Token无效");
        }
    }
}
