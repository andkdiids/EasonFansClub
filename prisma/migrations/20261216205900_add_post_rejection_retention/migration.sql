CREATE TABLE `PostRejectionRetention` (
    `postId` VARCHAR(191) NOT NULL,
    `rejectedAt` DATETIME(3) NOT NULL,
    `recoverableUntil` DATETIME(3) NOT NULL,
    `nextEligibleAt` DATETIME(3) NOT NULL,
    `editLeaseUntil` DATETIME(3) NULL,
    `noticeCommittedAt` DATETIME(3) NULL,
    INDEX `PostRejectionRetention_due_idx` (`nextEligibleAt`, `postId`),
    PRIMARY KEY (`postId`),
    CONSTRAINT `PostRejectionRetention_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `Post`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
