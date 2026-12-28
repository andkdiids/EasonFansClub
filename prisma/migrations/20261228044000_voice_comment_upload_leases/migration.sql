-- AlterTable
ALTER TABLE `VoiceCommentResource` ADD COLUMN `attachPayloadHash` CHAR(64) NULL,
    ADD COLUMN `currentAttemptId` VARCHAR(191) NULL,
    ADD COLUMN `hasAudibleSignal` BOOLEAN NULL,
    ADD COLUMN `hasText` BOOLEAN NULL,
    ADD COLUMN `sourceBytes` INTEGER NULL,
    ADD COLUMN `sourceMime` VARCHAR(100) NULL,
    ADD COLUMN `sourceSha256` CHAR(64) NULL;

-- CreateTable
CREATE TABLE `VoiceUploadAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NOT NULL,
    `leaseToken` VARCHAR(64) NOT NULL,
    `storageKey` VARCHAR(191) NOT NULL,
    `state` VARCHAR(24) NOT NULL DEFAULT 'PROCESSING',
    `sourceSha256` CHAR(64) NOT NULL,
    `verifiedSha256` CHAR(64) NULL,
    `verifiedBytes` INTEGER NULL,
    `leaseExpiresAt` DATETIME(3) NOT NULL,
    `errorCode` VARCHAR(80) NULL,
    `finishedAt` DATETIME(3) NULL,
    `storageDeletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VoiceUploadAttempt_leaseToken_key`(`leaseToken`),
    UNIQUE INDEX `VoiceUploadAttempt_storageKey_key`(`storageKey`),
    INDEX `VoiceUploadAttempt_resourceId_state_idx`(`resourceId`, `state`),
    INDEX `VoiceUploadAttempt_state_leaseExpiresAt_storageDeletedAt_idx`(`state`, `leaseExpiresAt`, `storageDeletedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `VoiceUploadAttempt` ADD CONSTRAINT `VoiceUploadAttempt_resourceId_fkey` FOREIGN KEY (`resourceId`) REFERENCES `VoiceCommentResource`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
