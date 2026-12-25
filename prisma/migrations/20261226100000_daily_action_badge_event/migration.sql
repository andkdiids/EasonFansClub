-- CreateTable
CREATE TABLE `DailyActionBadgeEvent` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(24) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `dateKey` VARCHAR(10) NOT NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `availableAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lockedAt` DATETIME(3) NULL,
    `lockToken` VARCHAR(64) NULL,
    `lastErrorCode` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    INDEX `DailyActionBadgeEvent_retry_idx`(`status`, `availableAt`, `lockedAt`),
    INDEX `DailyActionBadgeEvent_userId_idx`(`userId`),
    UNIQUE INDEX `DailyActionBadgeEvent_kind_sourceId_key`(`kind`, `sourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `DailyActionBadgeEvent` ADD CONSTRAINT `DailyActionBadgeEvent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
