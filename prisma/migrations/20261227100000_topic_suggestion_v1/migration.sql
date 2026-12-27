-- Add a private, separately gated long-term topic suggestion program. No legacy activity or reward row changes.
CREATE TABLE `TopicSuggestionProgram` (
  `activityId` VARCHAR(191) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`activityId`),
  CONSTRAINT `TopicSuggestionProgram_activityId_fkey` FOREIGN KEY (`activityId`) REFERENCES `Activity`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TopicSuggestionSection` (
  `id` VARCHAR(191) NOT NULL,
  `activityId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `description` VARCHAR(500) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT TRUE,
  `rewardPoints` INTEGER NOT NULL DEFAULT 0,
  `badgeId` VARCHAR(191) NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `TopicSuggestionSection_activityId_enabled_sortOrder_idx`(`activityId`,`enabled`,`sortOrder`),
  CONSTRAINT `TopicSuggestionSection_activityId_fkey` FOREIGN KEY (`activityId`) REFERENCES `TopicSuggestionProgram`(`activityId`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TopicSuggestionSubmission` (
  `id` VARCHAR(191) NOT NULL,
  `activityId` VARCHAR(191) NOT NULL,
  `sectionId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `requestKey` VARCHAR(64) NOT NULL,
  `payloadHash` CHAR(64) NOT NULL,
  `body` TEXT NOT NULL,
  `sectionName` VARCHAR(100) NOT NULL,
  `ruleVersion` INTEGER NOT NULL,
  `rewardPoints` INTEGER NOT NULL,
  `badgeId` VARCHAR(191) NULL,
  `status` ENUM('PENDING','APPROVED','REJECTED','WITHDRAWN') NOT NULL DEFAULT 'PENDING',
  `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reviewedAt` DATETIME(3) NULL,
  `reviewedById` VARCHAR(191) NULL,
  `rejectReason` VARCHAR(500) NULL,
  `rewardedAt` DATETIME(3) NULL,
  `badgeRecordId` VARCHAR(191) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `TopicSuggestionSubmission_owner_retry_key`(`userId`,`activityId`,`requestKey`),
  INDEX `TopicSuggestionSubmission_activityId_status_submittedAt_idx`(`activityId`,`status`,`submittedAt`),
  INDEX `TopicSuggestionSubmission_sectionId_idx`(`sectionId`),
  CONSTRAINT `TopicSuggestionSubmission_activityId_fkey` FOREIGN KEY (`activityId`) REFERENCES `TopicSuggestionProgram`(`activityId`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `TopicSuggestionSubmission_sectionId_fkey` FOREIGN KEY (`sectionId`) REFERENCES `TopicSuggestionSection`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `TopicSuggestionSubmission_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TopicSuggestionImage` (
  `id` VARCHAR(191) NOT NULL,
  `activityId` VARCHAR(191) NOT NULL,
  `uploadedByUserId` VARCHAR(191) NOT NULL,
  `submissionId` VARCHAR(191) NULL,
  `storageKey` VARCHAR(191) NOT NULL,
  `mimeType` VARCHAR(64) NOT NULL,
  `size` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `TopicSuggestionImage_storageKey_key`(`storageKey`),
  INDEX `TopicSuggestionImage_owner_scope_idx`(`uploadedByUserId`,`activityId`,`submissionId`),
  INDEX `TopicSuggestionImage_submissionId_idx`(`submissionId`),
  CONSTRAINT `TopicSuggestionImage_activityId_fkey` FOREIGN KEY (`activityId`) REFERENCES `TopicSuggestionProgram`(`activityId`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `TopicSuggestionImage_uploadedByUserId_fkey` FOREIGN KEY (`uploadedByUserId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `TopicSuggestionImage_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `TopicSuggestionSubmission`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
