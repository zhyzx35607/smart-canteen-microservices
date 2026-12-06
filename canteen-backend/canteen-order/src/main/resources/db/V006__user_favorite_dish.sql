-- Run after V005 on an existing database before starting the order service.
CREATE TABLE IF NOT EXISTS user_favorite_dish (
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
