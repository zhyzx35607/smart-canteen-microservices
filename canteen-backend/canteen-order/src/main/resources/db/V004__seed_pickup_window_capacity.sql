-- Run after V003 on existing databases before starting the order service.
CREATE TABLE IF NOT EXISTS pickup_window_capacity (
    merchant_id BIGINT NOT NULL,
    biz_date DATE NOT NULL,
    pickup_window VARCHAR(11) NOT NULL,
    capacity INT NOT NULL DEFAULT 12,
    reserved_count INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (merchant_id, biz_date, pickup_window),
    CONSTRAINT chk_pickup_window_capacity CHECK (capacity >= 0),
    CONSTRAINT chk_pickup_window_reserved CHECK (reserved_count >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO canteen_order.pickup_window_capacity (merchant_id, biz_date, pickup_window, capacity, reserved_count)
SELECT dm.merchant_id, dm.biz_date,
       CONCAT(DATE_FORMAT(TIMESTAMPADD(MINUTE, slots.n * 30, dm.sell_start), '%H:%i'), '-',
              DATE_FORMAT(TIMESTAMPADD(MINUTE, (slots.n + 1) * 30, dm.sell_start), '%H:%i')),
       12,
       (SELECT COUNT(*) FROM canteen_order.orders o
        WHERE o.merchant_id = dm.merchant_id
          AND o.pickup_window = CONCAT(DATE_FORMAT(TIMESTAMPADD(MINUTE, slots.n * 30, dm.sell_start), '%H:%i'), '-',
                                       DATE_FORMAT(TIMESTAMPADD(MINUTE, (slots.n + 1) * 30, dm.sell_start), '%H:%i'))
          AND o.placed_at >= dm.biz_date
          AND o.placed_at < DATE_ADD(dm.biz_date, INTERVAL 1 DAY)
          AND o.status NOT IN ('CANCELLED', 'CANCELED', 'TIMEOUT_CLOSED'))
FROM canteen_menu.daily_menu dm
CROSS JOIN (
    SELECT ones.n + tens.n * 10 AS n
    FROM (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
          UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) ones
    CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) tens
) slots
WHERE dm.biz_date = CURDATE()
  AND TIMESTAMPADD(MINUTE, (slots.n + 1) * 30, dm.sell_start) <= dm.sell_end;
