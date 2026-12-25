CREATE TABLE `BadgeCdClip` (
    `badgeId` VARCHAR(191) NOT NULL,
    `revision` VARCHAR(191) NOT NULL,
    `songId` VARCHAR(191) NOT NULL,
    `sourceRevision` VARCHAR(191) NOT NULL,
    `bindingUpdatedAt` DATETIME(3) NOT NULL,
    `assetKey` VARCHAR(191) NOT NULL,
    `assetEtag` VARCHAR(191) NOT NULL,
    `size` INTEGER NOT NULL,
    `startMs` INTEGER NOT NULL,
    `durationMs` INTEGER NOT NULL,
    `excerptStartMs` INTEGER NOT NULL,
    `excerptEndMs` INTEGER NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `evidenceRef` VARCHAR(250) NOT NULL,
    `approvedById` VARCHAR(191) NOT NULL,
    `approvedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `BadgeCdClip_revision_key`(`revision`),
    PRIMARY KEY (`badgeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `BadgeCdClip` ADD CONSTRAINT `BadgeCdClip_badgeId_fkey` FOREIGN KEY (`badgeId`) REFERENCES `BadgeCdMusic`(`badgeId`) ON DELETE CASCADE ON UPDATE CASCADE;
