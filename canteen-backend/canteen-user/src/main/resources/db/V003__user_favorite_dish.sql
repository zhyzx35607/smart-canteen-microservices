-- Create account-scoped favorites in the user database and preserve existing favorites.
CREATE TABLE IF NOT EXISTS canteen_user.user_favorite_dish (
    id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    merchant_id BIGINT NOT NULL,
    dish_name_snapshot VARCHAR(100) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_user_favorite_dish (user_id, dish_id),
    KEY idx_user_favorite_created (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Older releases stored favorites in canteen_order. Copy them when that table exists.
SET @legacy_favorites_exist = (
    SELECT COUNT(*)
    FROM information_schema.tables
    WHERE table_schema = 'canteen_order'
      AND table_name = 'user_favorite_dish'
);
SET @copy_legacy_favorites = IF(
    @legacy_favorites_exist > 0,
    'INSERT IGNORE INTO canteen_user.user_favorite_dish (user_id, dish_id, merchant_id, dish_name_snapshot, created_at) SELECT user_id, dish_id, merchant_id, dish_name_snapshot, created_at FROM canteen_order.user_favorite_dish',
    'SELECT 1'
);
PREPARE copy_legacy_favorites_statement FROM @copy_legacy_favorites;
EXECUTE copy_legacy_favorites_statement;
DEALLOCATE PREPARE copy_legacy_favorites_statement;
