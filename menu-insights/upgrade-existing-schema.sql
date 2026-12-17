USE canteen_menu;

SET @menu_insights_columns = (
    SELECT GROUP_CONCAT(
        CONCAT('ADD COLUMN `', needed.column_name, '` ', needed.definition)
        ORDER BY needed.column_name SEPARATOR ', '
    )
    FROM (
        SELECT 'allergens' AS column_name, 'VARCHAR(500) DEFAULT NULL' AS definition
        UNION ALL SELECT 'allergen_info_provided', 'TINYINT(1) NOT NULL DEFAULT 0'
        UNION ALL SELECT 'calories_kcal', 'INT DEFAULT NULL'
        UNION ALL SELECT 'carbs_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'dietary_tags', 'VARCHAR(300) DEFAULT NULL'
        UNION ALL SELECT 'fat_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'fiber_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'ingredients', 'VARCHAR(2000) DEFAULT NULL'
        UNION ALL SELECT 'protein_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'sodium_mg', 'INT DEFAULT NULL'
        UNION ALL SELECT 'spice_level', 'TINYINT DEFAULT NULL'
        UNION ALL SELECT 'sugar_grams', 'INT DEFAULT NULL'
    ) AS needed
    LEFT JOIN information_schema.columns existing
        ON existing.table_schema = DATABASE()
        AND existing.table_name = 'dish'
        AND existing.column_name = needed.column_name
    WHERE existing.column_name IS NULL
);

SET @menu_insights_sql = IF(
    @menu_insights_columns IS NULL,
    'SELECT 1',
    CONCAT('ALTER TABLE `dish` ', @menu_insights_columns)
);
PREPARE menu_insights_statement FROM @menu_insights_sql;
EXECUTE menu_insights_statement;
DEALLOCATE PREPARE menu_insights_statement;

-- Match V006: existing non-empty allergen declarations are known declarations.
UPDATE `dish`
SET `allergen_info_provided` = 1
WHERE `allergens` IS NOT NULL AND TRIM(`allergens`) <> '';
