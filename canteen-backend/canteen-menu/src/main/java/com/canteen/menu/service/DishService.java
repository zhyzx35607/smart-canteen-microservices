package com.canteen.menu.service;

import cn.hutool.core.bean.BeanUtil;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.DishCreateRequest;
import com.canteen.menu.dto.DishVO;
import com.canteen.menu.entity.Dish;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.mapper.DishMapper;
import com.canteen.menu.mapper.MerchantMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDate;

@Slf4j
@Service
@RequiredArgsConstructor
public class DishService {

    private final DishMapper dishMapper;
    private final MerchantMapper merchantMapper;
    private final StockService stockService;

    public StockService.MerchantStockAnalysis analyzeMerchant(long merchantId, LocalDate date) {
        if (merchantMapper.selectById(merchantId) == null) {
            throw new BusinessException(ResultCode.MENU_MERCHANT_NOT_FOUND);
        }
        return stockService.analyzeMerchant(merchantId, date);
    }

    public Page<DishVO> listDishes(Long merchantId, Integer onShelf, int page, int size) {
        Page<Dish> pageParam = new Page<>(page, size);
        LambdaQueryWrapper<Dish> wrapper = new LambdaQueryWrapper<>();
        if (merchantId != null) {
            wrapper.eq(Dish::getMerchantId, merchantId);
        }
        if (onShelf != null) {
            wrapper.eq(Dish::getOnShelf, onShelf);
        }
        wrapper.orderByDesc(Dish::getCreatedAt);

        Page<Dish> result = dishMapper.selectPage(pageParam, wrapper);
        Page<DishVO> voPage = new Page<>(result.getCurrent(), result.getSize(), result.getTotal());
        voPage.setRecords(result.getRecords().stream().map(this::toVO).toList());
        return voPage;
    }

    public DishVO createDish(DishCreateRequest req) {
        Merchant merchant = merchantMapper.selectById(req.getMerchantId());
        if (merchant == null) {
            throw new BusinessException(ResultCode.MENU_MERCHANT_NOT_FOUND);
        }

        Dish dish = new Dish();
        BeanUtil.copyProperties(req, dish);
        dish.setAllergenInfoProvided(Boolean.TRUE.equals(req.getAllergenInfoProvided())
                || hasDeclaredAllergens(dish.getAllergens()));
        dish.setOnShelf(1);
        dishMapper.insert(dish);

        log.info("Dish created: id={}, name={}, merchantId={}", dish.getId(), dish.getName(), dish.getMerchantId());
        return toVO(dish);
    }

    public DishVO updateDish(Long id, DishCreateRequest req) {
        Dish dish = dishMapper.selectById(id);
        if (dish == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }

        dish.setName(req.getName());
        dish.setPriceCents(req.getPriceCents());
        dish.setImageUrl(req.getImageUrl());
        if (req.getThreshold() != null) {
            dish.setThreshold(req.getThreshold());
        }
        if (req.getAveragePrepSeconds() != null) {
            dish.setAveragePrepSeconds(req.getAveragePrepSeconds());
        }
        if (req.wasNutritionFieldSupplied("caloriesKcal")) {
            dish.setCaloriesKcal(req.getCaloriesKcal());
        }
        if (req.wasNutritionFieldSupplied("proteinGrams")) {
            dish.setProteinGrams(req.getProteinGrams());
        }
        if (req.wasNutritionFieldSupplied("carbsGrams")) dish.setCarbsGrams(req.getCarbsGrams());
        if (req.wasNutritionFieldSupplied("fatGrams")) dish.setFatGrams(req.getFatGrams());
        if (req.wasNutritionFieldSupplied("fiberGrams")) dish.setFiberGrams(req.getFiberGrams());
        if (req.wasNutritionFieldSupplied("sodiumMg")) dish.setSodiumMg(req.getSodiumMg());
        if (req.wasNutritionFieldSupplied("sugarGrams")) dish.setSugarGrams(req.getSugarGrams());
        if (req.getIngredients() != null) dish.setIngredients(req.getIngredients());
        if (req.getAllergens() != null) dish.setAllergens(req.getAllergens());
        if (req.getDietaryTags() != null) dish.setDietaryTags(req.getDietaryTags());
        if (req.wasSpiceLevelSupplied()) dish.setSpiceLevel(req.getSpiceLevel());
        if (req.getAllergenInfoProvided() != null) dish.setAllergenInfoProvided(req.getAllergenInfoProvided());
        // A non-empty declaration is itself evidence that the merchant supplied allergen information.
        // This keeps older clients that omit the review checkbox from making declared allergens look unknown.
        if (hasDeclaredAllergens(dish.getAllergens())) dish.setAllergenInfoProvided(true);
        dishMapper.updateById(dish);

        log.info("Dish updated: id={}", id);
        return toVO(dish);
    }

    public void toggleShelf(Long id) {
        Dish dish = dishMapper.selectById(id);
        if (dish == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        dish.setOnShelf(dish.getOnShelf() == 1 ? 0 : 1);
        dishMapper.updateById(dish);
        log.info("Dish shelf toggled: id={}, onShelf={}", id, dish.getOnShelf());
    }

    public StockService.StockView getStockView(Long id) {
        return stockService.getStockView(id);
    }

    public boolean belongsToMerchant(long dishId, Long merchantId) {
        var dish = dishMapper.selectById(dishId);
        return merchantId != null && dish != null && merchantId.equals(dish.getMerchantId());
    }

    public StockService.StockView estimateStock(Long id, int stockLeft) {
        return stockService.estimateStock(id, stockLeft);
    }

    public DishVO getDish(Long id) {
        Dish dish = dishMapper.selectById(id);
        if (dish == null) {
            throw new BusinessException(ResultCode.MENU_DISH_NOT_FOUND);
        }
        return toVO(dish);
    }

    private DishVO toVO(Dish dish) {
        DishVO vo = new DishVO();
        BeanUtil.copyProperties(dish, vo);
        vo.setAllergenInfoProvided(Boolean.TRUE.equals(dish.getAllergenInfoProvided()));
        return vo;
    }

    private boolean hasDeclaredAllergens(String allergens) {
        return allergens != null && !allergens.isBlank();
    }
}
