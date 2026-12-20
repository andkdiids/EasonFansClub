ALTER TABLE `BadgeGifAsset` ADD COLUMN `targetBadgeId` VARCHAR(191) NULL;
CREATE INDEX `BadgeGifAsset_target_uploader_created_id_idx` ON `BadgeGifAsset`(`targetBadgeId`, `uploaderId`, `createdAt`, `id`);
