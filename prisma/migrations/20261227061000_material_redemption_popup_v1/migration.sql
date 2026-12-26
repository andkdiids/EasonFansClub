-- The popup is an additive, independently gated system. No existing material,
-- order, stock, balance or registration rows are modified or backfilled.
CREATE TABLE `MaterialRedemptionReminder` (
  `materialId` VARCHAR(191) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT TRUE,
  `imageUrl` TEXT NULL,
  `title` VARCHAR(100) NULL,
  `description` VARCHAR(500) NULL,
  `startOffsetMinutes` INT NULL,
  `endOffsetMinutes` INT NULL,
  `stoppedForDate` CHAR(10) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`materialId`),
  INDEX `MaterialRedemptionReminder_enabled_materialId_idx` (`enabled`, `materialId`),
  CONSTRAINT `MaterialRedemptionReminder_materialId_fkey`
    FOREIGN KEY (`materialId`) REFERENCES `MaterialRedemption`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MaterialReminderExposure` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `materialId` VARCHAR(191) NOT NULL,
  `activityKey` VARCHAR(191) NOT NULL,
  `redemptionDate` CHAR(10) NOT NULL,
  `claimNonce` VARCHAR(64) NOT NULL,
  `claimedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `exchangeEndAt` DATETIME(3) NOT NULL,
  `shownAt` DATETIME(3) NULL,
  `clickedAt` DATETIME(3) NULL,
  `dismissedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `MaterialReminderExposure_owner_scope_key` (`userId`, `materialId`, `activityKey`, `redemptionDate`),
  INDEX `MaterialReminderExposure_owner_nonce_idx` (`userId`, `claimNonce`),
  INDEX `MaterialReminderExposure_material_day_idx` (`materialId`, `activityKey`, `redemptionDate`),
  CONSTRAINT `MaterialReminderExposure_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `MaterialReminderExposure_materialId_fkey`
    FOREIGN KEY (`materialId`) REFERENCES `MaterialRedemption`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MaterialReminderAttribution` (
  `orderId` VARCHAR(191) NOT NULL,
  `exposureId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`),
  UNIQUE INDEX `MaterialReminderAttribution_exposureId_key` (`exposureId`),
  CONSTRAINT `MaterialReminderAttribution_orderId_fkey`
    FOREIGN KEY (`orderId`) REFERENCES `MaterialRedemptionOrder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `MaterialReminderAttribution_exposureId_fkey`
    FOREIGN KEY (`exposureId`) REFERENCES `MaterialReminderExposure`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
