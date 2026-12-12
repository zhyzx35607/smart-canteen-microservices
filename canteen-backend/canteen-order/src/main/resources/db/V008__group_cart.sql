CREATE TABLE group_cart (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(20) NOT NULL,
    merchant_id BIGINT NOT NULL,
    creator_user_id BIGINT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL,
    submitted_order_id BIGINT DEFAULT NULL,
    total_cents INT NOT NULL DEFAULT 0,
    UNIQUE KEY uk_group_cart_code (code),
    KEY idx_group_cart_expiry (status, expires_at)
);

CREATE TABLE group_cart_member (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    cart_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    is_creator TINYINT(1) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    left_at TIMESTAMP DEFAULT NULL,
    subtotal_cents INT NOT NULL DEFAULT 0,
    UNIQUE KEY uk_group_cart_member (cart_id, user_id),
    KEY idx_group_cart_member_cart (cart_id)
);

CREATE TABLE group_cart_item (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    cart_id BIGINT NOT NULL,
    member_id BIGINT NOT NULL,
    dish_id BIGINT NOT NULL,
    dish_name VARCHAR(100) NOT NULL,
    unit_price_cents INT NOT NULL,
    quantity INT NOT NULL,
    note VARCHAR(200) DEFAULT NULL,
    line_total_cents INT NOT NULL,
    KEY idx_group_cart_item_member (member_id),
    KEY idx_group_cart_item_cart_dish (cart_id, dish_id)
);
