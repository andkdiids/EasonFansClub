CREATE TABLE `GuessSongPlaybackPreparation` (
    `sessionQuestionId` VARCHAR(191) NOT NULL,
    `requestKey` VARCHAR(191) NOT NULL,
    `audioVariantId` VARCHAR(191) NOT NULL,
    `expectedPlayCount` INTEGER NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `mediaFirstByteAt` DATETIME(3) NULL,
    INDEX `GuessSongPlaybackPreparation_expiresAt_idx` (`expiresAt`),
    PRIMARY KEY (`sessionQuestionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `GuessSongPlaybackPreparation` ADD CONSTRAINT `GuessSongPlaybackPreparation_sessionQuestionId_fkey` FOREIGN KEY (`sessionQuestionId`) REFERENCES `GuessSongSessionQuestion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
