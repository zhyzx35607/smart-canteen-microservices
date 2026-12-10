CREATE TABLE IF NOT EXISTS canteen_user.user_saved_meal (
    id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    merchant_id BIGINT NOT NULL,
    name VARCHAR(80) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_user_saved_meal_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS canteen_user.user_saved_meal_item (
    id BIGINT NOT NULL AUTO_INCREMENT,
    saved_meal_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    dish_name_snapshot VARCHAR(100) NOT NULL,
    quantity INT NOT NULL,
    saved_price_cents INT NULL,
    PRIMARY KEY (id),
    KEY idx_user_saved_meal_item (saved_meal_id),
    CONSTRAINT fk_user_saved_meal_item_meal
        FOREIGN KEY (saved_meal_id) REFERENCES canteen_user.user_saved_meal (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
