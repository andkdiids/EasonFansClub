-- CreateTable
CREATE TABLE `PharmacyRankingSettlement` (
    `campaignId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `score` INTEGER NOT NULL,
    `rank` INTEGER NOT NULL,
    `points` INTEGER NOT NULL,
    `collected` INTEGER NOT NULL,
    `complete` BOOLEAN NOT NULL,
    `achievedAt` DATETIME(3) NOT NULL,
    `settledAt` DATETIME(3) NOT NULL,
    `ruleVersion` INTEGER NOT NULL,

    INDEX `PharmacyRankSettlement_board_idx`(`campaignId`, `kind`, `rank`, `achievedAt`, `userId`),
    INDEX `PharmacyRankSettlement_total_idx`(`kind`, `userId`, `campaignId`),
    PRIMARY KEY (`campaignId`, `kind`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PharmacyRankingPointPolicy` (
    `version` INTEGER NOT NULL,
    `pointBands` JSON NOT NULL,
    `effectiveAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdById` VARCHAR(191) NOT NULL,

    INDEX `PharmacyRankingPointPolicy_effectiveAt_version_idx`(`effectiveAt`, `version`),
    PRIMARY KEY (`version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PharmacyRankingSettlement` ADD CONSTRAINT `PharmacyRankingSettlement_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `PharmacyRankingPeriod`(`campaignId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PharmacyRankingSettlement` ADD CONSTRAINT `PharmacyRankingSettlement_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
