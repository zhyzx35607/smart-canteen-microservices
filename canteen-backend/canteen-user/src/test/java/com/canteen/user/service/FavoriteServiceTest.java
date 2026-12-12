package com.canteen.user.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.canteen.common.result.Result;
import com.canteen.user.dto.FavoriteVO;
import com.canteen.user.entity.FavoriteDish;
import com.canteen.user.feign.MenuDishClient;
import com.canteen.user.feign.MenuInventoryClient;
import com.canteen.user.feign.MenuMerchantClient;
import com.canteen.user.mapper.FavoriteDishMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class FavoriteServiceTest {

    @BeforeAll
    static void initializeFavoriteDishLambdaMetadata() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), "test"), FavoriteDish.class);
    }

    @Mock
    private FavoriteDishMapper favoriteDishMapper;

    @Mock
    private MenuDishClient menuDishClient;

    @Mock
    private MenuInventoryClient menuInventoryClient;

    @Mock
    private MenuMerchantClient menuMerchantClient;

    @InjectMocks
    private FavoriteService favoriteService;

    @Test
    void listReturnsLiveDishAndWindowDataForCurrentUser() {
        FavoriteDish favorite = new FavoriteDish();
        favorite.setUserId(42L);
        favorite.setDishId(7L);
        favorite.setMerchantId(3L);
        favorite.setDishNameSnapshot("旧菜名");
        when(favoriteDishMapper.selectList(any())).thenReturn(List.of(favorite));

        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setName("今日菜名");
        dish.setPriceCents(1250);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(9);
        inventory.setAvailable(true);
        inventory.setOnTodayMenu(true);
        inventory.setAvailabilityFrom(LocalTime.of(10, 0));
        inventory.setAvailabilityUntil(LocalTime.of(14, 0));
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));

        MenuMerchantClient.MerchantInfo merchant = new MenuMerchantClient.MerchantInfo();
        merchant.setName("一号食堂");
        merchant.setCounterId("A-03");
        when(menuMerchantClient.getMerchant(3L)).thenReturn(Result.success(merchant));

        MenuMerchantClient.WindowHoursStatus window = new MenuMerchantClient.WindowHoursStatus();
        window.setAcceptingOrders(true);
        when(menuMerchantClient.getWindowHours(3L)).thenReturn(Result.success(window));

        List<FavoriteVO> favorites = favoriteService.listFavorites(42L);

        ArgumentCaptor<LambdaQueryWrapper<FavoriteDish>> query = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(favoriteDishMapper).selectList(query.capture());
        assertThat(query.getValue().getSqlSegment()).contains("user_id");
        assertThat(query.getValue().getParamNameValuePairs().values()).contains(42L);
        assertThat(favorites).singleElement().satisfies(view -> {
            assertThat(view.getDishName()).isEqualTo("今日菜名");
            assertThat(view.getCurrentPriceCents()).isEqualTo(1250);
            assertThat(view.getMerchantName()).isEqualTo("一号食堂");
            assertThat(view.getCounterId()).isEqualTo("A-03");
            assertThat(view.getStockLeft()).isEqualTo(9);
            assertThat(view.getAvailable()).isTrue();
        });
    }

    @Test
    void addAndRemoveKeepFavoritesScopedToTheCurrentUser() {
        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setName("今日菜名");
        dish.setPriceCents(1250);
        dish.setOnShelf(0);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));
        when(favoriteDishMapper.selectOne(any())).thenReturn(null);

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(0);
        inventory.setAvailable(false);
        inventory.setOnTodayMenu(true);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));
        when(menuMerchantClient.getMerchant(3L)).thenReturn(Result.success(null));

        FavoriteVO saved = favoriteService.addFavorite(42L, 7L, 3L);

        ArgumentCaptor<FavoriteDish> inserted = ArgumentCaptor.forClass(FavoriteDish.class);
        verify(favoriteDishMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getUserId()).isEqualTo(42L);
        assertThat(inserted.getValue().getDishNameSnapshot()).isEqualTo("今日菜名");
        assertThat(saved.getCurrentPriceCents()).isEqualTo(1250);

        favoriteService.removeFavorite(42L, 7L);
        ArgumentCaptor<LambdaQueryWrapper<FavoriteDish>> deleteQuery = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(favoriteDishMapper).delete(deleteQuery.capture());
        assertThat(deleteQuery.getValue().getSqlSegment()).contains("user_id", "dish_id");
        assertThat(deleteQuery.getValue().getParamNameValuePairs().values()).contains(42L, 7L);
    }

    @Test
    void listKeepsFavoriteWhenDishIsNotOnTodaysMenu() {
        FavoriteDish favorite = new FavoriteDish();
        favorite.setUserId(42L);
        favorite.setDishId(7L);
        favorite.setMerchantId(3L);
        when(favoriteDishMapper.selectList(any())).thenReturn(List.of(favorite));

        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(0);
        inventory.setAvailable(false);
        inventory.setOnTodayMenu(false);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));
        when(menuMerchantClient.getMerchant(3L)).thenReturn(Result.success(null));

        assertThat(favoriteService.listFavorites(42L)).singleElement().satisfies(view -> {
            assertThat(view.getDishId()).isEqualTo(7L);
            assertThat(view.getAvailable()).isFalse();
            assertThat(view.getAvailabilityStatus()).isEqualTo("NOT_ON_MENU");
            assertThat(view.getReason()).isEqualTo("今日未供应");
        });
    }

    @Test
    void listKeepsFavoriteUnavailableWhenMerchantWasRemoved() {
        FavoriteDish favorite = new FavoriteDish();
        favorite.setUserId(42L);
        favorite.setDishId(7L);
        favorite.setMerchantId(3L);
        when(favoriteDishMapper.selectList(any())).thenReturn(List.of(favorite));

        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(5);
        inventory.setAvailable(true);
        inventory.setOnTodayMenu(true);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));
        when(menuMerchantClient.getMerchant(3L)).thenReturn(Result.success(null));

        assertThat(favoriteService.listFavorites(42L)).singleElement().satisfies(view -> {
            assertThat(view.getAvailable()).isFalse();
            assertThat(view.getAvailabilityStatus()).isEqualTo("WINDOW_CLOSED");
            assertThat(view.getReason()).isEqualTo("窗口已下线");
        });
    }

    @Test
    void listDistinguishesPausedWindowFromRegularClosedWindow() {
        FavoriteDish favorite = new FavoriteDish();
        favorite.setUserId(42L);
        favorite.setDishId(7L);
        favorite.setMerchantId(3L);
        when(favoriteDishMapper.selectList(any())).thenReturn(List.of(favorite));

        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(5);
        inventory.setAvailable(true);
        inventory.setOnTodayMenu(true);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));
        when(menuMerchantClient.getMerchant(3L)).thenReturn(Result.success(new MenuMerchantClient.MerchantInfo()));

        MenuMerchantClient.WindowHoursStatus paused = new MenuMerchantClient.WindowHoursStatus();
        paused.setStatus("PAUSED");
        paused.setAcceptingOrders(false);
        paused.setPauseReason("设备检修");
        MenuMerchantClient.WindowHoursStatus closed = new MenuMerchantClient.WindowHoursStatus();
        closed.setStatus("CLOSED");
        closed.setAcceptingOrders(false);
        when(menuMerchantClient.getWindowHours(3L))
                .thenReturn(Result.success(paused), Result.success(closed));

        FavoriteVO pausedView = favoriteService.listFavorites(42L).get(0);
        FavoriteVO closedView = favoriteService.listFavorites(42L).get(0);

        assertThat(pausedView.getAvailable()).isFalse();
        assertThat(pausedView.getAvailabilityStatus()).isEqualTo("WINDOW_PAUSED");
        assertThat(pausedView.getReason()).isEqualTo("设备检修");
        assertThat(closedView.getAvailable()).isFalse();
        assertThat(closedView.getAvailabilityStatus()).isEqualTo("WINDOW_CLOSED");
        assertThat(closedView.getReason()).isEqualTo("窗口当前未营业");
    }

    @Test
    void pausedWindowRemainsVisibleWhenDishIsOutsideItsSupplyWindow() {
        FavoriteDish favorite = new FavoriteDish();
        favorite.setUserId(42L);
        favorite.setDishId(7L);
        favorite.setMerchantId(3L);
        when(favoriteDishMapper.selectList(any())).thenReturn(List.of(favorite));

        MenuDishClient.DishInfo dish = new MenuDishClient.DishInfo();
        dish.setId(7L);
        dish.setMerchantId(3L);
        dish.setOnShelf(1);
        when(menuDishClient.getDish(7L)).thenReturn(Result.success(dish));

        MenuInventoryClient.InventoryInfo inventory = new MenuInventoryClient.InventoryInfo();
        inventory.setStockLeft(5);
        inventory.setAvailable(false);
        inventory.setOnTodayMenu(true);
        inventory.setAvailabilityFrom(LocalTime.MAX);
        when(menuInventoryClient.getInventory(7L)).thenReturn(Result.success(inventory));
        when(menuMerchantClient.getMerchant(3L)).thenReturn(Result.success(new MenuMerchantClient.MerchantInfo()));

        MenuMerchantClient.WindowHoursStatus paused = new MenuMerchantClient.WindowHoursStatus();
        paused.setStatus("PAUSED");
        paused.setPauseReason("设备检修");
        when(menuMerchantClient.getWindowHours(3L)).thenReturn(Result.success(paused));

        assertThat(favoriteService.listFavorites(42L)).singleElement().satisfies(view -> {
            assertThat(view.getAvailable()).isFalse();
            assertThat(view.getAvailabilityStatus()).isEqualTo("WINDOW_PAUSED");
            assertThat(view.getReason()).isEqualTo("设备检修");
        });
    }
}
