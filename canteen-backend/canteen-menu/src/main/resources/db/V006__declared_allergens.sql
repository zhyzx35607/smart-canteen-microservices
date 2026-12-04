ALTER TABLE `dish`
    ADD COLUMN `allergen_info_provided` TINYINT(1) NOT NULL DEFAULT 0 AFTER `dietary_tags`;

-- A populated legacy declaration is known; empty legacy values remain unknown.
UPDATE `dish`
SET `allergen_info_provided` = 1
WHERE `allergens` IS NOT NULL AND TRIM(`allergens`) <> '';
