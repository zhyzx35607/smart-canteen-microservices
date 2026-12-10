-- Run once on an existing canteen_order database before starting the updated order service.
ALTER TABLE order_item ADD COLUMN note VARCHAR(200) DEFAULT NULL;
