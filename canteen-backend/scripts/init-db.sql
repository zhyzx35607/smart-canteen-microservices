CREATE DATABASE IF NOT EXISTS `canteen_user` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `canteen_menu` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `canteen_order` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ========== canteen_user ==========
USE `canteen_user`;

CREATE TABLE IF NOT EXISTS `user` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `phone` VARCHAR(20) NOT NULL,
    `student_no` VARCHAR(50) DEFAULT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `nickname` VARCHAR(100) DEFAULT '',
    `role` VARCHAR(32) DEFAULT 'user',
    `merchant_id` BIGINT DEFAULT NULL,
    `avatar` VARCHAR(500) DEFAULT '',
    `status` TINYINT NOT NULL DEFAULT 1,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    `deleted_at` DATETIME DEFAULT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_phone` (`phone`),
    UNIQUE KEY `uk_student_no` (`student_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `refresh_token` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `token_jti` VARCHAR(64) NOT NULL,
    `expires_at` DATETIME NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_jti` (`token_jti`),
    KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== canteen_menu ==========
USE `canteen_menu`;

CREATE TABLE IF NOT EXISTS `merchant` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `counter_id` VARCHAR(50) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    `deleted_at` DATETIME DEFAULT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_counter_id` (`counter_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dish` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `merchant_id` BIGINT NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `price_cents` INT NOT NULL,
    `image_url` VARCHAR(500) DEFAULT '',
    `on_shelf` TINYINT NOT NULL DEFAULT 1,
    `threshold` INT NOT NULL DEFAULT 5,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    `deleted_at` DATETIME DEFAULT NULL,
    `average_prep_seconds` INT NOT NULL DEFAULT 120,
    `calories_kcal` INT DEFAULT NULL,
    `protein_grams` INT DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_merchant_id` (`merchant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_menu` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `merchant_id` BIGINT NOT NULL,
    `biz_date` DATE NOT NULL,
    `sell_start` TIME NOT NULL,
    `sell_end` TIME NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    `deleted_at` DATETIME DEFAULT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_merchant_date` (`merchant_id`, `biz_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_menu_item` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `daily_menu_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `stock_init` INT NOT NULL DEFAULT 0,
    `stock_left` INT NOT NULL DEFAULT 0,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `stock_adjustment` INT NOT NULL DEFAULT 0,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_menu_dish` (`daily_menu_id`, `dish_id`),
    KEY `idx_dish_id` (`dish_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== canteen_order ==========
USE `canteen_order`;

CREATE TABLE IF NOT EXISTS `orders` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `merchant_id` BIGINT NOT NULL,
    `counter_id` VARCHAR(50) NOT NULL,
    `pickup_window` VARCHAR(11) DEFAULT NULL,
    `status` VARCHAR(30) NOT NULL DEFAULT 'CREATED',
    `total_cents` INT NOT NULL,
    `paid_cents` INT NOT NULL DEFAULT 0,
    `refunded_cents` INT NOT NULL DEFAULT 0,
    `paid_at` DATETIME DEFAULT NULL,
    `idempotency_key` CHAR(64) DEFAULT NULL,
    `request_fingerprint` CHAR(64) DEFAULT NULL,
    `pickup_code` VARCHAR(20) DEFAULT NULL,
    `placed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `accepted_at` DATETIME DEFAULT NULL,
    `ready_at` DATETIME DEFAULT NULL,
    `picked_at` DATETIME DEFAULT NULL,
    `canceled_at` DATETIME DEFAULT NULL,
    `cancel_reason` VARCHAR(200) DEFAULT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    `deleted_at` DATETIME DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_user_id` (`user_id`),
    KEY `idx_status_placed_at` (`status`, `placed_at`),
    KEY `idx_placed_at` (`placed_at`),
    KEY `idx_pickup_code` (`pickup_code`),
    UNIQUE KEY `uk_order_idempotency` (`user_id`, `idempotency_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_item` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `dish_name_snapshot` VARCHAR(100) NOT NULL,
    `unit_price` INT NOT NULL,
    `quantity` INT NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_order_id` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

USE `canteen_menu`;

CREATE TABLE IF NOT EXISTS `stock_reservation` (
    `order_id` BIGINT NOT NULL PRIMARY KEY,
    `business_date` DATE NOT NULL,
    `quantities` VARCHAR(2000) NOT NULL,
    `state` VARCHAR(16) NOT NULL,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Fictional reference data. User accounts are created through registration.
INSERT IGNORE INTO `merchant` (`id`, `name`, `counter_id`) VALUES
(1, '星云川味档口', 'C01'),
(2, '星云粤味档口', 'C02'),
(3, '星云面食档口', 'C03');

INSERT IGNORE INTO `dish` (`id`, `merchant_id`, `name`, `price_cents`, `threshold`, `calories_kcal`, `protein_grams`) VALUES
(1, 1, '麻婆豆腐', 1200, 5, 340, 18),
(2, 1, '回锅肉', 1800, 5, 490, 25),
(3, 1, '水煮鱼', 2500, 3, 440, 32),
(4, 2, '白切鸡', 2200, 5, 390, 29),
(5, 2, '煲仔饭', 1500, 5, 500, 21),
(6, 3, '牛肉面', 1600, 5, 520, 24),
(7, 3, '炸酱面', 1200, 5, 480, 19);

-- Demo lunch menus are available immediately after a fresh local database starts.
SET @demo_sell_start_sec = LEAST(CEIL(TIME_TO_SEC(CURTIME()) / 1800) * 1800, 84600);
SET @demo_sell_end_sec = LEAST(@demo_sell_start_sec + 10800, 86399);
INSERT IGNORE INTO `daily_menu` (`merchant_id`, `biz_date`, `sell_start`, `sell_end`)
SELECT `id`, CURDATE(), SEC_TO_TIME(@demo_sell_start_sec), SEC_TO_TIME(@demo_sell_end_sec) FROM `merchant`;

INSERT IGNORE INTO `daily_menu_item` (`daily_menu_id`, `dish_id`, `stock_init`, `stock_left`)
SELECT dm.`id`, d.`id`, 30, 30
FROM `daily_menu` dm
JOIN `dish` d ON d.`merchant_id` = dm.`merchant_id`
WHERE dm.`biz_date` = CURDATE();
