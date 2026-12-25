-- A NULL queue timestamp is a transactional cancellation, not a new deadline.
ALTER TABLE `PostRejectionRetention` MODIFY `nextEligibleAt` DATETIME(3) NULL;

CREATE TABLE `PostRejectedRecoveryDraft` (
    `postId` VARCHAR(191) NOT NULL,
    `rejectedAt` DATETIME(3) NOT NULL,
    `noticeCommittedAt` DATETIME(3) NOT NULL,
    `postUpdatedAt` DATETIME(3) NOT NULL,
    `titleOverride` VARCHAR(120) NULL,
    `contentOverride` LONGTEXT NULL,
    `version` INTEGER NOT NULL,
    `savedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`postId`),
    CONSTRAINT `PostRejectedRecoveryDraft_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `PostRejectionRetention`(`postId`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
