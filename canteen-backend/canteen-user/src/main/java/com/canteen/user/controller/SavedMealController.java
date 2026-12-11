package com.canteen.user.controller;

import com.canteen.common.result.Result;
import com.canteen.user.dto.SavedMealRequest;
import com.canteen.user.dto.SavedMealVO;
import com.canteen.user.service.SavedMealService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/saved-meals")
@RequiredArgsConstructor
public class SavedMealController {

    private final SavedMealService savedMealService;

    @GetMapping
    public Result<List<SavedMealVO>> list(@RequestHeader(value = "X-User-Id", required = false) Long userId) {
        return Result.success(savedMealService.list(userId));
    }

    @PostMapping
    public Result<SavedMealVO> save(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                    @Valid @RequestBody SavedMealRequest request) {
        return Result.success(savedMealService.save(userId, request));
    }

    @PutMapping("/{id}")
    public Result<SavedMealVO> update(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                      @PathVariable Long id,
                                      @Valid @RequestBody SavedMealRequest request) {
        return Result.success(savedMealService.update(userId, id, request));
    }

    @GetMapping("/{id}")
    public Result<SavedMealVO> get(@RequestHeader(value = "X-User-Id", required = false) Long userId,
                                   @PathVariable Long id) {
        return Result.success(savedMealService.get(userId, id));
    }
}
