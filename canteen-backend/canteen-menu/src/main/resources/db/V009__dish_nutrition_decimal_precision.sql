-- Preserve existing values while allowing the one-decimal precision used by the dish form.
ALTER TABLE `dish`
    MODIFY COLUMN `calories_kcal` DECIMAL(11,1) DEFAULT NULL,
    MODIFY COLUMN `protein_grams` DECIMAL(11,1) DEFAULT NULL,
    MODIFY COLUMN `fat_grams` DECIMAL(11,1) DEFAULT NULL,
    MODIFY COLUMN `carbs_grams` DECIMAL(11,1) DEFAULT NULL,
    MODIFY COLUMN `fiber_grams` DECIMAL(11,1) DEFAULT NULL,
    MODIFY COLUMN `sodium_mg` DECIMAL(11,1) DEFAULT NULL,
    MODIFY COLUMN `sugar_grams` DECIMAL(11,1) DEFAULT NULL;
