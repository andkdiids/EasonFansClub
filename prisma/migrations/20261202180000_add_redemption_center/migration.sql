-- ECFC_REDEMPTION_CENTER_V1：兑换码活动、兑换码与兑换记录。
-- 奖品快照写入 RedemptionCode.rewardSnapshot，活动后续编辑不影响已生成兑换码。
-- CreateTable
CREATE TABLE `RedemptionCampaign` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(1000) NULL,
    `status` ENUM('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED') NOT NULL DEFAULT 'DRAFT',
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `rewardType` ENUM('BADGE', 'POINTS', 'BADGE_AND_POINTS') NOT NULL,
    `badgeId` VARCHAR(191) NULL,
    `badgeName` VARCHAR(120) NULL,
    `badgeIconUrl` VARCHAR(500) NULL,
    `pointsAmount` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `RedemptionCampaign_status_startsAt_endsAt_idx`(`status`, `startsAt`, `endsAt`),
    INDEX `RedemptionCampaign_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RedemptionCode` (
    `id` VARCHAR(191) NOT NULL,
    `campaignId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `status` ENUM('UNUSED', 'REDEEMED', 'DISABLED') NOT NULL DEFAULT 'UNUSED',
    `batchId` VARCHAR(64) NOT NULL,
    `remark` VARCHAR(500) NULL,
    `rewardSnapshot` JSON NOT NULL,
    `redeemedByUserId` VARCHAR(191) NULL,
    `redeemedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `RedemptionCode_code_key`(`code`),
    INDEX `RedemptionCode_campaignId_status_createdAt_idx`(`campaignId`, `status`, `createdAt`),
    INDEX `RedemptionCode_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RedemptionRecord` (
    `id` VARCHAR(191) NOT NULL,
    `codeId` VARCHAR(191) NOT NULL,
    `campaignId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING', 'GRANTED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `rewardSnapshot` JSON NOT NULL,
    `badgeGranted` BOOLEAN NOT NULL DEFAULT false,
    `badgeAlreadyOwned` BOOLEAN NOT NULL DEFAULT false,
    `pointsAmount` INTEGER NOT NULL DEFAULT 0,
    `pointsBusinessKey` VARCHAR(191) NULL,
    `errorMessage` VARCHAR(500) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `RedemptionRecord_codeId_key`(`codeId`),
    UNIQUE INDEX `RedemptionRecord_idempotencyKey_key`(`idempotencyKey`),
    UNIQUE INDEX `RedemptionRecord_pointsBusinessKey_key`(`pointsBusinessKey`),
    INDEX `RedemptionRecord_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `RedemptionRecord_campaignId_status_createdAt_idx`(`campaignId`, `status`, `createdAt`),
    UNIQUE INDEX `RedemptionRecord_campaignId_userId_key`(`campaignId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `RedemptionCode` ADD CONSTRAINT `RedemptionCode_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `RedemptionCampaign`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RedemptionRecord` ADD CONSTRAINT `RedemptionRecord_codeId_fkey` FOREIGN KEY (`codeId`) REFERENCES `RedemptionCode`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RedemptionRecord` ADD CONSTRAINT `RedemptionRecord_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `RedemptionCampaign`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

