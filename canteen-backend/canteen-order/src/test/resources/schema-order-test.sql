CREATE TABLE IF NOT EXISTS orders (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    merchant_id BIGINT NOT NULL,
    counter_id VARCHAR(50) NOT NULL,
    pickup_window VARCHAR(11) DEFAULT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'CREATED',
    total_cents INT NOT NULL,
    paid_cents INT NOT NULL DEFAULT 0,
    refunded_cents INT NOT NULL DEFAULT 0,
    paid_at TIMESTAMP DEFAULT NULL,
    idempotency_key CHAR(64) DEFAULT NULL,
    request_fingerprint CHAR(64) DEFAULT NULL,
    pickup_code VARCHAR(20) DEFAULT NULL,
    placed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    accepted_at TIMESTAMP DEFAULT NULL,
    ready_at TIMESTAMP DEFAULT NULL,
    picked_at TIMESTAMP DEFAULT NULL,
    canceled_at TIMESTAMP DEFAULT NULL,
    cancel_reason VARCHAR(200) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP DEFAULT NULL,
    UNIQUE (user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS order_item (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    dish_name_snapshot VARCHAR(100) NOT NULL,
    ingredients_snapshot VARCHAR(2000) DEFAULT NULL,
    allergens_snapshot VARCHAR(500) DEFAULT NULL,
    dietary_tags_snapshot VARCHAR(300) DEFAULT NULL,
    allergen_info_provided_snapshot TINYINT(1) NOT NULL DEFAULT 0,
    unit_price INT NOT NULL,
    quantity INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pickup_window_capacity (
    merchant_id BIGINT NOT NULL,
    biz_date DATE NOT NULL,
    pickup_window VARCHAR(11) NOT NULL,
    capacity INT NOT NULL DEFAULT 12,
    reserved_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (merchant_id, biz_date, pickup_window)
);

CREATE TABLE IF NOT EXISTS user_favorite_dish (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    merchant_id BIGINT NOT NULL,
    dish_name_snapshot VARCHAR(100) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, dish_id)
);
