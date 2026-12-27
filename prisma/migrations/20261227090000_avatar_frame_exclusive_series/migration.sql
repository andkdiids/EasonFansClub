-- Additive only. Existing frames and ownership records retain their original rights.
CREATE TABLE `AvatarFrameSeries` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `AvatarFrame` ADD COLUMN `seriesId` VARCHAR(191) NULL;
CREATE INDEX `AvatarFrame_seriesId_idx` ON `AvatarFrame`(`seriesId`);
ALTER TABLE `AvatarFrame` ADD CONSTRAINT `AvatarFrame_seriesId_fkey` FOREIGN KEY (`seriesId`) REFERENCES `AvatarFrameSeries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE `AvatarFrameSeriesChoice` (
  `userId` VARCHAR(191) NOT NULL,
  `seriesId` VARCHAR(191) NOT NULL,
  `avatarFrameId` VARCHAR(191) NOT NULL,
  `chosenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`userId`, `seriesId`),
  INDEX `AvatarFrameSeriesChoice_seriesId_idx`(`seriesId`),
  INDEX `AvatarFrameSeriesChoice_avatarFrameId_idx`(`avatarFrameId`),
  CONSTRAINT `AvatarFrameSeriesChoice_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `AvatarFrameSeriesChoice_seriesId_fkey` FOREIGN KEY (`seriesId`) REFERENCES `AvatarFrameSeries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `AvatarFrameSeriesChoice_avatarFrameId_fkey` FOREIGN KEY (`avatarFrameId`) REFERENCES `AvatarFrame`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
