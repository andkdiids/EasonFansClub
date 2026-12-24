-- Preserve existing automatic covers and legacy upload clients.
ALTER TABLE `WebPostVideoAsset` ADD COLUMN `coverTimeMs` INTEGER NULL;
