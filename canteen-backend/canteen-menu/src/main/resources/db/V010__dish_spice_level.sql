-- The initialization schema already has this column. Add it only to databases
-- created before spice levels were introduced.
SET @spice_level_column = (
    SELECT IF(
        EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = DATABASE()
              AND table_name = 'dish'
              AND column_name = 'spice_level'
        ),
        NULL,
        'ADD COLUMN `spice_level` TINYINT DEFAULT NULL AFTER `dietary_tags`'
    )
);

SET @spice_level_sql = IF(
    @spice_level_column IS NULL,
    'SELECT 1',
    CONCAT('ALTER TABLE `dish` ', @spice_level_column)
);
PREPARE spice_level_statement FROM @spice_level_sql;
EXECUTE spice_level_statement;
DEALLOCATE PREPARE spice_level_statement;
