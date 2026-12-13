SET NAMES utf8mb4;
SET time_zone = '+08:00';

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

CREATE TABLE IF NOT EXISTS `user_favorite_dish` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `merchant_id` BIGINT NOT NULL,
    `dish_name_snapshot` VARCHAR(100) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_user_favorite_dish` (`user_id`, `dish_id`),
    KEY `idx_user_favorite_created` (`user_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_saved_meal` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `merchant_id` BIGINT NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_user_saved_meal_user` (`user_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_saved_meal_item` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `saved_meal_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `dish_name_snapshot` VARCHAR(100) NOT NULL,
    `quantity` INT NOT NULL,
    `saved_price_cents` INT DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_user_saved_meal_item` (`saved_meal_id`),
    CONSTRAINT `fk_user_saved_meal_item_meal`
        FOREIGN KEY (`saved_meal_id`) REFERENCES `user_saved_meal` (`id`) ON DELETE CASCADE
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

CREATE TABLE IF NOT EXISTS `merchant_window_period` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `merchant_id` BIGINT NOT NULL,
    `day_of_week` TINYINT NOT NULL,
    `open_time` TIME NOT NULL,
    `close_time` TIME NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_window_period_merchant_day` (`merchant_id`, `day_of_week`, `open_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `merchant_window_pause` (
    `merchant_id` BIGINT NOT NULL,
    `paused` TINYINT(1) NOT NULL DEFAULT 0,
    `resume_at` DATETIME DEFAULT NULL,
    `pause_reason` VARCHAR(200) DEFAULT NULL,
    PRIMARY KEY (`merchant_id`)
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
    `calories_kcal` DECIMAL(11,1) DEFAULT NULL,
    `protein_grams` DECIMAL(11,1) DEFAULT NULL,
    `carbs_grams` DECIMAL(11,1) DEFAULT NULL,
    `fat_grams` DECIMAL(11,1) DEFAULT NULL,
    `fiber_grams` DECIMAL(11,1) DEFAULT NULL,
    `sodium_mg` DECIMAL(11,1) DEFAULT NULL,
    `sugar_grams` DECIMAL(11,1) DEFAULT NULL,
    `ingredients` VARCHAR(2000) DEFAULT NULL,
    `allergens` VARCHAR(500) DEFAULT NULL,
    `dietary_tags` VARCHAR(300) DEFAULT NULL,
    `allergen_info_provided` TINYINT(1) NOT NULL DEFAULT 0,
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
    `sold_out` TINYINT NOT NULL DEFAULT 0,
    `availability_from` TIME DEFAULT NULL,
    `availability_until` TIME DEFAULT NULL,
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

CREATE TABLE IF NOT EXISTS `pickup_window_capacity` (
    `merchant_id` BIGINT NOT NULL,
    `biz_date` DATE NOT NULL,
    `pickup_window` VARCHAR(11) NOT NULL,
    `capacity` INT NOT NULL DEFAULT 12,
    `reserved_count` INT NOT NULL DEFAULT 0,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`merchant_id`, `biz_date`, `pickup_window`),
    CONSTRAINT `chk_pickup_window_capacity` CHECK (`capacity` >= 0),
    CONSTRAINT `chk_pickup_window_reserved` CHECK (`reserved_count` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_item` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `dish_name_snapshot` VARCHAR(100) NOT NULL,
    `unit_price` INT NOT NULL,
    `quantity` INT NOT NULL,
    `ingredients_snapshot` VARCHAR(2000) DEFAULT NULL,
    `allergens_snapshot` VARCHAR(500) DEFAULT NULL,
    `dietary_tags_snapshot` VARCHAR(300) DEFAULT NULL,
    `allergen_info_provided_snapshot` TINYINT(1) NOT NULL DEFAULT 0,
    `note` VARCHAR(200) DEFAULT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_order_id` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dish_review` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT NOT NULL,
    `order_item_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `user_id` BIGINT NOT NULL,
    `rating` TINYINT NOT NULL,
    `content` VARCHAR(200) NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_dish_review_order_item` (`order_item_id`),
    KEY `idx_dish_review_recent` (`dish_id`, `updated_at`, `id`),
    CONSTRAINT `chk_dish_review_rating` CHECK (`rating` BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

USE `canteen_menu`;

CREATE TABLE IF NOT EXISTS `stock_reservation` (
    `order_id` BIGINT NOT NULL PRIMARY KEY,
    `business_date` DATE NOT NULL,
    `quantities` VARCHAR(2000) NOT NULL,
    `state` VARCHAR(16) NOT NULL,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `inventory_adjustment` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `menu_item_id` BIGINT NOT NULL,
    `dish_id` BIGINT NOT NULL,
    `merchant_id` BIGINT NOT NULL,
    `operator_id` BIGINT DEFAULT NULL,
    `action` VARCHAR(32) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `stock_before` INT NOT NULL DEFAULT 0,
    `stock_after` INT NOT NULL DEFAULT 0,
    `sold_out_before` TINYINT NOT NULL DEFAULT 0,
    `sold_out_after` TINYINT NOT NULL DEFAULT 0,
    `availability_from_before` TIME DEFAULT NULL,
    `availability_until_before` TIME DEFAULT NULL,
    `availability_from_after` TIME DEFAULT NULL,
    `availability_until_after` TIME DEFAULT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_inventory_adjustment_dish` (`dish_id`, `created_at`),
    KEY `idx_inventory_adjustment_merchant` (`merchant_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Fictional reference data. User accounts are created through registration.
INSERT IGNORE INTO `merchant` (`id`, `name`, `counter_id`) VALUES
(1, '星云川味档口', 'C01'),
(2, '星云粤味档口', 'C02'),
(3, '星云面食档口', 'C03');

-- 仅在没有既有配置时为演示商家设置全周营业时段，保留订单服务的营业校验。
INSERT INTO `merchant_window_period` (`merchant_id`, `day_of_week`, `open_time`, `close_time`)
SELECT 1, weekdays.`day_of_week`, '00:00:00', '23:59:59'
FROM (
    SELECT 1 AS `day_of_week` UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL
    SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7
) AS weekdays
WHERE EXISTS (SELECT 1 FROM `merchant` WHERE `id` = 1)
  AND NOT EXISTS (SELECT 1 FROM `merchant_window_period` WHERE `merchant_id` = 1);

INSERT IGNORE INTO `dish` (`id`, `merchant_id`, `name`, `price_cents`, `threshold`, `calories_kcal`, `protein_grams`, `carbs_grams`, `fat_grams`, `fiber_grams`, `sodium_mg`, `sugar_grams`, `ingredients`, `allergens`, `dietary_tags`) VALUES
(1, 1, '麻婆豆腐', 1200, 5, 340, 18, 22, 19, 4, 780, 3, '豆腐,猪肉,豆瓣酱,花椒', '大豆', '高蛋白'),
(2, 1, '回锅肉', 1800, 5, 490, 25, 16, 34, 2, 920, 4, '猪肉,青椒,蒜苗,豆瓣酱', '大豆', '无麸质'),
(3, 1, '水煮鱼', 2500, 3, 440, 32, 12, 28, 3, 1050, 2, '鱼片,豆芽,辣椒,花椒', '鱼类,大豆', '高蛋白,无麸质'),
(4, 2, '白切鸡', 2200, 5, 390, 29, 3, 27, 0, 640, 1, '鸡肉,姜,葱', '', '高蛋白,低碳水'),
(5, 2, '煲仔饭', 1500, 5, 500, 21, 58, 20, 2, 880, 3, '大米,腊肠,鸡蛋,酱油', '鸡蛋,大豆', ''),
(6, 3, '牛肉面', 1600, 5, 520, 24, 67, 16, 3, 1150, 4, '牛肉,小麦面条,青菜', '含麸质', '高蛋白'),
(7, 3, '炸酱面', 1200, 5, 480, 19, 62, 17, 4, 990, 6, '小麦面条,猪肉,黄豆酱', '含麸质,大豆', ''),
(8, 1, '花生香辣鸡', 1900, 5, 560, 36, 24, 34, 5, 870, 5, '鸡腿肉,花生,辣椒,酱油', '花生,大豆', '高蛋白,含坚果'),
(9, 1, '香菇青菜豆腐饭', 1500, 5, 380, 19, 58, 9, 6, 520, 3, '大米,豆腐,香菇,青菜,菜籽油', '大豆', '素食,纯素,无麸质,无乳制品');

-- Existing non-empty declarations remain known; empty legacy values stay explicitly unknown.
UPDATE `dish` SET `allergen_info_provided` = 1 WHERE `allergens` IS NOT NULL AND TRIM(`allergens`) <> '';

-- Demo lunch menus are available immediately after a fresh local database starts.
SET @demo_sell_start_sec = LEAST(FLOOR(TIME_TO_SEC(CURTIME()) / 1800) * 1800, 75600);
SET @demo_sell_end_sec = LEAST(@demo_sell_start_sec + 10800, 86399);
INSERT IGNORE INTO `daily_menu` (`merchant_id`, `biz_date`, `sell_start`, `sell_end`)
SELECT `id`, CURDATE(), SEC_TO_TIME(@demo_sell_start_sec), SEC_TO_TIME(@demo_sell_end_sec) FROM `merchant`;

INSERT IGNORE INTO `daily_menu_item` (`daily_menu_id`, `dish_id`, `stock_init`, `stock_left`, `availability_from`, `availability_until`)
SELECT dm.`id`, d.`id`, 30, 30, dm.`sell_start`, dm.`sell_end`
FROM `daily_menu` dm
JOIN `dish` d ON d.`merchant_id` = dm.`merchant_id`
WHERE dm.`biz_date` = CURDATE();

-- Half-hour pickup slots are derived from each menu's sell window and seeded with a 12-order capacity.
INSERT IGNORE INTO `canteen_order`.`pickup_window_capacity` (`merchant_id`, `biz_date`, `pickup_window`, `capacity`, `reserved_count`)
SELECT dm.`merchant_id`, dm.`biz_date`,
       CONCAT(DATE_FORMAT(TIMESTAMPADD(MINUTE, slots.`n` * 30, dm.`sell_start`), '%H:%i'), '-',
              DATE_FORMAT(TIMESTAMPADD(MINUTE, (slots.`n` + 1) * 30, dm.`sell_start`), '%H:%i')),
       12, 0
FROM `daily_menu` dm
CROSS JOIN (
    SELECT ones.`n` + tens.`n` * 10 AS `n`
    FROM (SELECT 0 AS `n` UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
          UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) ones
    CROSS JOIN (SELECT 0 AS `n` UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) tens
) slots
WHERE dm.`biz_date` = CURDATE()
  AND TIMESTAMPADD(MINUTE, (slots.`n` + 1) * 30, dm.`sell_start`) <= dm.`sell_end`;
