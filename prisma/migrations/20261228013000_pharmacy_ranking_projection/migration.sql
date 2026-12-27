-- CreateTable
CREATE TABLE `PharmacyRankingPeriod` (
    `campaignId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `coverUrl` TEXT NULL,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `targetEvidence` VARCHAR(32) NOT NULL,
    `targets` JSON NOT NULL,
    `ruleVersion` INTEGER NOT NULL,
    `pointBands` JSON NOT NULL,
    `backfillComplete` BOOLEAN NOT NULL DEFAULT false,
    `sealedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PharmacyRankingPeriod_sealedAt_endsAt_idx`(`sealedAt`, `endsAt`),
    PRIMARY KEY (`campaignId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PharmacyRankingUserPeriod` (
    `campaignId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `state` JSON NOT NULL,
    `evidence` VARCHAR(32) NOT NULL,
    `actualDraws` INTEGER NOT NULL,
    `cost` BIGINT NOT NULL,
    `collected` INTEGER NOT NULL,
    `completionOrdinal` INTEGER NULL,
    `completedAt` DATETIME(3) NULL,
    `firstDrawAt` DATETIME(3) NULL,
    `lastDrawAt` DATETIME(3) NULL,
    `fortuneScore` INTEGER NULL,
    `blackScore` INTEGER NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PharmacyRankUser_fortune_idx`(`campaignId`, `fortuneScore`, `completedAt`, `userId`),
    INDEX `PharmacyRankUser_black_idx`(`campaignId`, `blackScore`, `userId`),
    INDEX `PharmacyRankUser_owner_idx`(`userId`, `campaignId`),
    PRIMARY KEY (`campaignId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PharmacyRankingPeriod` ADD CONSTRAINT `PharmacyRankingPeriod_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `PharmacyCampaign`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PharmacyRankingUserPeriod` ADD CONSTRAINT `PharmacyRankingUserPeriod_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `PharmacyRankingPeriod`(`campaignId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PharmacyRankingUserPeriod` ADD CONSTRAINT `PharmacyRankingUserPeriod_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

