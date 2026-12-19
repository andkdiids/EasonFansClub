CREATE TABLE `BadgeGifAsset` (
  `id` VARCHAR(36) NOT NULL,
  `uploaderId` VARCHAR(191) NOT NULL,
  `sourceKey` VARCHAR(191) NOT NULL,
  `sourceBytes` INTEGER NOT NULL,
  `sourceSha256` CHAR(64) NULL,
  `state` ENUM('UPLOADING','QUEUED','PROCESSING','READY','REJECTED','FAILED','CANCELLED') NOT NULL DEFAULT 'UPLOADING',
  `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `leaseToken` VARCHAR(36) NULL,
  `leaseUntil` DATETIME(3) NULL,
  `failureCode` VARCHAR(48) NULL,
  `displayKey` VARCHAR(191) NULL,
  `displayBytes` INTEGER NULL,
  `displaySha256` CHAR(64) NULL,
  `posterKey` VARCHAR(191) NULL,
  `width` INTEGER NULL,
  `height` INTEGER NULL,
  `frameCount` INTEGER NULL,
  `durationCs` INTEGER NULL,
  `rawRepeatCount` INTEGER NULL,
  `metBytesTarget` BOOLEAN NULL,
  `verifiedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `BadgeGifAsset_sourceKey_key` (`sourceKey`),
  UNIQUE INDEX `BadgeGifAsset_displayKey_key` (`displayKey`),
  UNIQUE INDEX `BadgeGifAsset_posterKey_key` (`posterKey`),
  INDEX `BadgeGifAsset_state_nextAttemptAt_id_idx` (`state`, `nextAttemptAt`, `id`),
  INDEX `BadgeGifAsset_state_leaseUntil_id_idx` (`state`, `leaseUntil`, `id`),
  INDEX `BadgeGifAsset_uploaderId_createdAt_id_idx` (`uploaderId`, `createdAt`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `Badge` ADD COLUMN `motionAssetId` VARCHAR(36) NULL;
CREATE UNIQUE INDEX `Badge_motionAssetId_key` ON `Badge`(`motionAssetId`);
ALTER TABLE `Badge` ADD CONSTRAINT `Badge_motionAssetId_fkey` FOREIGN KEY (`motionAssetId`) REFERENCES `BadgeGifAsset`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
