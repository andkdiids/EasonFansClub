CREATE TABLE `PostDraftLifecycle` (
  `id` VARCHAR(64) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `state` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `payload` MEDIUMTEXT NOT NULL,
  `postId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `PostDraftLifecycle_postId_key` (`postId`),
  INDEX `PostDraftLifecycle_userId_state_updatedAt_id_idx` (`userId`, `state`, `updatedAt`, `id`),
  CONSTRAINT `PostDraftLifecycle_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
