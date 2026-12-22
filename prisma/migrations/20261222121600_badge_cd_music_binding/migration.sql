CREATE TABLE `BadgeCdMusic` (
    `badgeId` VARCHAR(191) NOT NULL,
    `songId` VARCHAR(191) NOT NULL,
    `startMs` INTEGER NOT NULL DEFAULT 0,
    `durationMs` INTEGER NOT NULL DEFAULT 60000,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `BadgeCdMusic_songId_idx`(`songId`),
    PRIMARY KEY (`badgeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `BadgeCdMusic` ADD CONSTRAINT `BadgeCdMusic_badgeId_fkey` FOREIGN KEY (`badgeId`) REFERENCES `Badge`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BadgeCdMusic` ADD CONSTRAINT `BadgeCdMusic_songId_fkey` FOREIGN KEY (`songId`) REFERENCES `MusicSong`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
