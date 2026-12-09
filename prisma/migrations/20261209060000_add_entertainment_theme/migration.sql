-- NULL preserves every existing user's classic entertainment palette.
-- Preset identifiers and canonical #rrggbb custom colors share one validated value.
ALTER TABLE `UserDisplayPreference` ADD COLUMN `entertainmentTheme` VARCHAR(24) NULL;
