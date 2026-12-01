-- FRIEND_RELATION_V3: persistent single proactive-message quota.
-- One row per (sender, recipient), never reset by unfollow/refollow.
-- Historical relation backfill is executed separately via the reviewed dry-run script.

CREATE TABLE `OpeningMessageQuota` (
    `id` VARCHAR(191) NOT NULL,
    `senderId` VARCHAR(191) NOT NULL,
    `recipientId` VARCHAR(191) NOT NULL,
    `conversationId` VARCHAR(191) NULL,
    `messageId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `consumedAt` DATETIME(3) NULL,

    INDEX `OpeningMessageQuota_recipientId_idx`(`recipientId`),
    UNIQUE INDEX `OpeningMessageQuota_senderId_recipientId_key`(`senderId`, `recipientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `OpeningMessageQuota` ADD CONSTRAINT `OpeningMessageQuota_senderId_fkey` FOREIGN KEY (`senderId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `OpeningMessageQuota` ADD CONSTRAINT `OpeningMessageQuota_recipientId_fkey` FOREIGN KEY (`recipientId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
