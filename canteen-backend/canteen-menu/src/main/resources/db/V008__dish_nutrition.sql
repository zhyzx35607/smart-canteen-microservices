-- Add nutrition values for databases created before dish nutrition was introduced.
-- The initialization schema already contains these columns, so this migration
-- checks information_schema and remains safe for both new and existing databases.
SET @dish_nutrition_columns = (
    SELECT GROUP_CONCAT(
        CONCAT('ADD COLUMN `', needed.column_name, '` ', needed.definition)
        ORDER BY needed.column_name SEPARATOR ', '
    )
    FROM (
        SELECT 'calories_kcal' AS column_name, 'INT DEFAULT NULL' AS definition
        UNION ALL SELECT 'protein_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'fat_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'carbs_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'fiber_grams', 'INT DEFAULT NULL'
        UNION ALL SELECT 'sodium_mg', 'INT DEFAULT NULL'
        UNION ALL SELECT 'sugar_grams', 'INT DEFAULT NULL'
    ) AS needed
    LEFT JOIN information_schema.columns existing
        ON existing.table_schema = DATABASE()
        AND existing.table_name = 'dish'
        AND existing.column_name = needed.column_name
    WHERE existing.column_name IS NULL
);

SET @dish_nutrition_sql = IF(
    @dish_nutrition_columns IS NULL,
    'SELECT 1',
    CONCAT('ALTER TABLE `dish` ', @dish_nutrition_columns)
);
PREPARE dish_nutrition_statement FROM @dish_nutrition_sql;
EXECUTE dish_nutrition_statement;
DEALLOCATE PREPARE dish_nutrition_statement;
