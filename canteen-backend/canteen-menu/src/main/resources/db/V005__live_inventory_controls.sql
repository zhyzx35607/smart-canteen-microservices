ALTER TABLE daily_menu_item
    ADD COLUMN sold_out TINYINT NOT NULL DEFAULT 0,
    ADD COLUMN availability_from TIME NULL,
    ADD COLUMN availability_until TIME NULL;

UPDATE daily_menu_item i
JOIN daily_menu m ON m.id = i.daily_menu_id
SET i.availability_from = m.sell_start,
    i.availability_until = m.sell_end
WHERE i.availability_from IS NULL OR i.availability_until IS NULL;

CREATE TABLE inventory_adjustment (
    id BIGINT NOT NULL AUTO_INCREMENT,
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
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_inventory_adjustment_dish (dish_id, created_at),
    KEY idx_inventory_adjustment_merchant (merchant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
