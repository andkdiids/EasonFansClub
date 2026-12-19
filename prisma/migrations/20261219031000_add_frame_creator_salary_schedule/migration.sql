CREATE TABLE `FrameCreatorSalaryPolicy` (
  `id` VARCHAR(191) NOT NULL,
  `version` INTEGER NOT NULL,
  `effectiveWeekStart` DATETIME(3) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `payoutMinute` INTEGER NOT NULL DEFAULT 10,
  `tier1Count` INTEGER NOT NULL DEFAULT 1,
  `tier1Points` INTEGER NOT NULL DEFAULT 27,
  `tier2Count` INTEGER NOT NULL DEFAULT 3,
  `tier2Points` INTEGER NOT NULL DEFAULT 74,
  `tier3Count` INTEGER NOT NULL DEFAULT 7,
  `tier3Points` INTEGER NOT NULL DEFAULT 127,
  `createdById` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `FrameCreatorSalaryPolicy_version_key` (`version`),
  INDEX `FrameCreatorSalaryPolicy_effectiveWeekStart_version_idx` (`effectiveWeekStart`, `version`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `FrameCreatorSalaryPeriod` (
  `weekStart` DATETIME(3) NOT NULL,
  `weekEnd` DATETIME(3) NOT NULL,
  `policyId` VARCHAR(191) NOT NULL,
  `cursorCreatorId` VARCHAR(191) NOT NULL DEFAULT '',
  `status` VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  `scannedAt` DATETIME(3) NULL,
  PRIMARY KEY (`weekStart`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `FrameCreatorSalaryRetry` (
  `weekStart` DATETIME(3) NOT NULL,
  `creatorId` VARCHAR(191) NOT NULL,
  `eligibleProjectCount` INTEGER NOT NULL,
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `nextAttemptAt` DATETIME(3) NOT NULL,
  `lastError` VARCHAR(64) NOT NULL,
  INDEX `FrameCreatorSalaryRetry_nextAttemptAt_weekStart_idx` (`nextAttemptAt`, `weekStart`),
  PRIMARY KEY (`weekStart`, `creatorId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `FrameCreatorSalaryPeriod` ADD CONSTRAINT `FrameCreatorSalaryPeriod_policyId_fkey` FOREIGN KEY (`policyId`) REFERENCES `FrameCreatorSalaryPolicy`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `FrameCreatorSalaryRetry` ADD CONSTRAINT `FrameCreatorSalaryRetry_weekStart_fkey` FOREIGN KEY (`weekStart`) REFERENCES `FrameCreatorSalaryPeriod`(`weekStart`) ON DELETE RESTRICT ON UPDATE CASCADE;
