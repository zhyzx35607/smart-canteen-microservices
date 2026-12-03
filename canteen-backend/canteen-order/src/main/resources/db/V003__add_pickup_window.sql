-- Run once on an existing canteen_order database before starting the updated order service.
ALTER TABLE orders ADD COLUMN pickup_window VARCHAR(11) DEFAULT NULL AFTER counter_id;
