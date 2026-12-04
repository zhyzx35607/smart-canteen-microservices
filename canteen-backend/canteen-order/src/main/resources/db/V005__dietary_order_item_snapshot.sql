-- Run after V004 on existing databases before starting the order service.
ALTER TABLE order_item
    ADD COLUMN ingredients_snapshot VARCHAR(2000) DEFAULT NULL,
    ADD COLUMN allergens_snapshot VARCHAR(500) DEFAULT NULL,
    ADD COLUMN dietary_tags_snapshot VARCHAR(300) DEFAULT NULL,
    ADD COLUMN allergen_info_provided_snapshot TINYINT(1) NOT NULL DEFAULT 0;
