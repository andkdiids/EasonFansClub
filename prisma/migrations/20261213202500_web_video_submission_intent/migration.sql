CREATE TABLE `WebPostVideoSubmission` (
    `postId` VARCHAR(191) NOT NULL,
    `assetIds` JSON NOT NULL,
    `topicNames` JSON NOT NULL,
    `requiresReview` BOOLEAN NOT NULL,
    `state` VARCHAR(20) NOT NULL DEFAULT 'PROCESSING',
    `nextCheckAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `WebPostVideoSubmission_due_idx` (`state`, `nextCheckAt`, `postId`),
    PRIMARY KEY (`postId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `WebPostVideoSubmission` ADD CONSTRAINT `WebPostVideoSubmission_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `Post`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
