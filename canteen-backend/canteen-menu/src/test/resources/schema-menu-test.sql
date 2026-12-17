CREATE TABLE IF NOT EXISTS dish (
    id BIGINT AUTO_INCREMENT,
    merchant_id BIGINT NOT NULL,
    name VARCHAR(100) NOT NULL,
    price_cents INT NOT NULL,
    image_url VARCHAR(500) DEFAULT '',
    on_shelf TINYINT NOT NULL DEFAULT 1,
    threshold INT NOT NULL DEFAULT 5,
    average_prep_seconds INT NOT NULL DEFAULT 120,
    calories_kcal DECIMAL(11,1) DEFAULT NULL,
    protein_grams DECIMAL(11,1) DEFAULT NULL,
    carbs_grams DECIMAL(11,1) DEFAULT NULL,
    fat_grams DECIMAL(11,1) DEFAULT NULL,
    fiber_grams DECIMAL(11,1) DEFAULT NULL,
    sodium_mg DECIMAL(11,1) DEFAULT NULL,
    sugar_grams DECIMAL(11,1) DEFAULT NULL,
    ingredients VARCHAR(2000) DEFAULT NULL,
    allergens VARCHAR(500) DEFAULT NULL,
    dietary_tags VARCHAR(300) DEFAULT NULL,
    spice_level TINYINT DEFAULT NULL,
    allergen_info_provided BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP DEFAULT NULL,
    PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS daily_menu (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    merchant_id BIGINT NOT NULL,
    biz_date DATE NOT NULL,
    sell_start TIME NOT NULL DEFAULT '00:00:00',
    sell_end TIME NOT NULL DEFAULT '23:59:59',
    deleted_at TIMESTAMP DEFAULT NULL
);


CREATE TABLE IF NOT EXISTS daily_menu_item (
    id BIGINT AUTO_INCREMENT,
    daily_menu_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    stock_init INT NOT NULL DEFAULT 0,
    stock_left INT NOT NULL DEFAULT 0,
    stock_adjustment INT NOT NULL DEFAULT 0,
    sold_out TINYINT NOT NULL DEFAULT 0,
    availability_from TIME DEFAULT NULL,
    availability_until TIME DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS inventory_adjustment (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    menu_item_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    merchant_id BIGINT NOT NULL,
    operator_id BIGINT DEFAULT NULL,
    action VARCHAR(32) NOT NULL,
    reason VARCHAR(255) NOT NULL,
    stock_before INT NOT NULL DEFAULT 0,
    stock_after INT NOT NULL DEFAULT 0,
    sold_out_before TINYINT NOT NULL DEFAULT 0,
    sold_out_after TINYINT NOT NULL DEFAULT 0,
    availability_from_before TIME DEFAULT NULL,
    availability_until_before TIME DEFAULT NULL,
    availability_from_after TIME DEFAULT NULL,
    availability_until_after TIME DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO dish (id, merchant_id, name, price_cents, on_shelf, threshold) VALUES
(1, 1, '麻婆豆腐', 1200, 1, 5),
(2, 1, '回锅肉', 1800, 1, 5),
(3, 1, '水煮鱼', 2500, 1, 3);

INSERT INTO daily_menu (id, merchant_id, biz_date) VALUES (1, 1, CURRENT_DATE);
INSERT INTO daily_menu_item (id, daily_menu_id, dish_id, stock_init, stock_left) VALUES
(1, 1, 1, 100, 100),
(2, 1, 2, 50, 50),
(3, 1, 3, 10, 10);


CREATE TABLE IF NOT EXISTS stock_reservation (
    order_id BIGINT NOT NULL PRIMARY KEY,
    business_date DATE NOT NULL,
    quantities VARCHAR(2000) NOT NULL,
    state VARCHAR(16) NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS merchant_window_period (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    merchant_id BIGINT NOT NULL,
    day_of_week TINYINT NOT NULL,
    open_time TIME NOT NULL,
    close_time TIME NOT NULL
);

CREATE TABLE IF NOT EXISTS merchant_window_pause (
    merchant_id BIGINT PRIMARY KEY,
    paused BOOLEAN NOT NULL DEFAULT FALSE,
    resume_at TIMESTAMP DEFAULT NULL,
    pause_reason VARCHAR(200) DEFAULT NULL
);
