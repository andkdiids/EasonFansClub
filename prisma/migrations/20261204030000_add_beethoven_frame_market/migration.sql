-- AlterTable
ALTER TABLE `PointLog` MODIFY `action` ENUM('POST_CREATE', 'REPLY_CREATE', 'DAILY_CHECK_IN', 'POST_LIKE_RECEIVED', 'ADMIN_ADJUST', 'REGISTER', 'LOGIN', 'CONTINUOUS_CHECK_IN_BONUS', 'FEATURED_POST', 'ACTIVITY_REWARD', 'BADGE_EXCHANGE', 'ENTERTAINMENT_DAILY_DRAW', 'POST_DAILY_FIRST', 'POST_COMMENT_DAILY', 'POST_COMMENT_RECEIVED', 'COMMENT_POST', 'COMMENT_REVOKE', 'GUESS_SONG_DUEL_WIN', 'USER_REWARD', 'CHECK_IN_MAKEUP', 'MATERIAL_REDEMPTION', 'MATERIAL_REDEMPTION_REFUND', 'ACTIVITY_REGISTRATION_FEE', 'ACTIVITY_REGISTRATION_REFUND', 'ACTIVITY_LOTTERY_PRIZE', 'PHARMACY_DRAW_COST', 'PHARMACY_PRIZE_REWARD', 'PHARMACY_DUPLICATE_RECYCLE', 'GROWTH_REWARD', 'GROWTH_REWARD_REVERSAL', 'GLOBAL_POINTS_GRANT', 'TOPIC_ACTIVITY_REWARD', 'SHUN_STEAL', 'SHUN_RECOVERY', 'SHUN_COMPENSATION', 'SHUN_BONUS', 'LEADERBOARD_WEEKLY_REWARD', 'LEADERBOARD_MONTHLY_REWARD', 'AVATAR_FRAME_PURCHASE', 'AVATAR_FRAME_RENEWAL', 'AVATAR_FRAME_CREATOR_SETTLEMENT') NOT NULL;

-- CreateTable
CREATE TABLE `FrameMarketAsset` (
    `id` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `storageKey` VARCHAR(191) NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `purpose` VARCHAR(16) NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `bytes` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FrameMarketAsset_storageKey_key`(`storageKey`),
    INDEX `FrameMarketAsset_ownerId_createdAt_idx`(`ownerId`, `createdAt`),
    INDEX `FrameMarketAsset_sha256_idx`(`sha256`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameSubmission` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `creatorId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `finalAssetId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(500) NOT NULL,
    `copyrightDeclaration` VARCHAR(1000) NOT NULL,
    `document` JSON NOT NULL,
    `sourceAssetIds` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `rejectReason` VARCHAR(1000) NULL,
    `reviewedById` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FrameSubmission_creatorId_status_submittedAt_idx`(`creatorId`, `status`, `submittedAt`),
    INDEX `FrameSubmission_status_submittedAt_idx`(`status`, `submittedAt`),
    UNIQUE INDEX `FrameSubmission_projectId_version_key`(`projectId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameMarketProduct` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `avatarFrameId` VARCHAR(191) NOT NULL,
    `creatorId` VARCHAR(191) NOT NULL,
    `activeSubmissionId` VARCHAR(191) NOT NULL,
    `listed` BOOLEAN NOT NULL DEFAULT true,
    `violationDisabled` BOOLEAN NOT NULL DEFAULT false,
    `saleCount` INTEGER NOT NULL DEFAULT 0,
    `renewalCount` INTEGER NOT NULL DEFAULT 0,
    `listedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `FrameMarketProduct_projectId_key`(`projectId`),
    UNIQUE INDEX `FrameMarketProduct_avatarFrameId_key`(`avatarFrameId`),
    UNIQUE INDEX `FrameMarketProduct_activeSubmissionId_key`(`activeSubmissionId`),
    INDEX `FrameMarketProduct_listed_violationDisabled_listedAt_idx`(`listed`, `violationDisabled`, `listedAt`),
    INDEX `FrameMarketProduct_creatorId_listed_idx`(`creatorId`, `listed`),
    INDEX `FrameMarketProduct_listed_saleCount_idx`(`listed`, `saleCount`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameMarketRule` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `price30` INTEGER NOT NULL DEFAULT 74,
    `price60` INTEGER NOT NULL DEFAULT 127,
    `revenueBasisPoints` INTEGER NOT NULL DEFAULT 150,
    `monthlyCapUnits` BIGINT NOT NULL DEFAULT 1874000,
    `capEffectiveMonth` VARCHAR(7) NOT NULL,
    `renewalHours` INTEGER NOT NULL DEFAULT 72,
    `effectiveAt` DATETIME(3) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FrameMarketRule_version_key`(`version`),
    INDEX `FrameMarketRule_effectiveAt_idx`(`effectiveAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameMarketExchange` (
    `id` VARCHAR(191) NOT NULL,
    `buyerId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `ruleId` VARCHAR(191) NOT NULL,
    `ownershipId` VARCHAR(191) NOT NULL,
    `pointLogId` VARCHAR(191) NOT NULL,
    `requestKey` VARCHAR(100) NOT NULL,
    `durationDays` INTEGER NOT NULL,
    `amount` INTEGER NOT NULL,
    `renewal` BOOLEAN NOT NULL,
    `previousExpiresAt` DATETIME(3) NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `confirmedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FrameMarketExchange_pointLogId_key`(`pointLogId`),
    INDEX `FrameMarketExchange_buyerId_confirmedAt_idx`(`buyerId`, `confirmedAt`),
    INDEX `FrameMarketExchange_productId_confirmedAt_idx`(`productId`, `confirmedAt`),
    UNIQUE INDEX `FrameMarketExchange_buyerId_requestKey_key`(`buyerId`, `requestKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameRevenueMonth` (
    `id` VARCHAR(191) NOT NULL,
    `creatorId` VARCHAR(191) NOT NULL,
    `month` VARCHAR(7) NOT NULL,
    `capUnits` BIGINT NOT NULL,
    `effectiveUnits` BIGINT NOT NULL DEFAULT 0,
    `theoreticalUnits` BIGINT NOT NULL DEFAULT 0,
    `excludedUnits` BIGINT NOT NULL DEFAULT 0,

    UNIQUE INDEX `FrameRevenueMonth_creatorId_month_key`(`creatorId`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameRevenueEntry` (
    `id` VARCHAR(191) NOT NULL,
    `exchangeId` VARCHAR(191) NOT NULL,
    `monthId` VARCHAR(191) NOT NULL,
    `theoreticalUnits` BIGINT NOT NULL,
    `effectiveUnits` BIGINT NOT NULL,
    `excludedUnits` BIGINT NOT NULL,
    `weekStart` DATETIME(3) NOT NULL,
    `earnedAt` DATETIME(3) NOT NULL,
    `settlementId` VARCHAR(191) NULL,

    UNIQUE INDEX `FrameRevenueEntry_exchangeId_key`(`exchangeId`),
    INDEX `FrameRevenueEntry_monthId_earnedAt_idx`(`monthId`, `earnedAt`),
    INDEX `FrameRevenueEntry_settlementId_weekStart_idx`(`settlementId`, `weekStart`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameRevenueAccount` (
    `creatorId` VARCHAR(191) NOT NULL,
    `carryUnits` BIGINT NOT NULL DEFAULT 0,
    `lifetimePaid` BIGINT NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`creatorId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameRevenueSettlement` (
    `id` VARCHAR(191) NOT NULL,
    `creatorId` VARCHAR(191) NOT NULL,
    `weekStart` DATETIME(3) NOT NULL,
    `weekEnd` DATETIME(3) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `effectiveExchangeCount` INTEGER NOT NULL DEFAULT 0,
    `effectiveUnits` BIGINT NOT NULL DEFAULT 0,
    `carryBefore` BIGINT NOT NULL DEFAULT 0,
    `paidPoints` INTEGER NOT NULL DEFAULT 0,
    `carryAfter` BIGINT NOT NULL DEFAULT 0,
    `pointLogId` VARCHAR(191) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `lastError` VARCHAR(1000) NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FrameRevenueSettlement_pointLogId_key`(`pointLogId`),
    INDEX `FrameRevenueSettlement_status_weekStart_idx`(`status`, `weekStart`),
    UNIQUE INDEX `FrameRevenueSettlement_creatorId_weekStart_key`(`creatorId`, `weekStart`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FrameAssetReference` (
    `id` VARCHAR(64) NOT NULL,
    `assetId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FrameAssetReference_projectId_submissionId_idx`(`projectId`, `submissionId`),
    INDEX `FrameAssetReference_assetId_idx`(`assetId`),
    INDEX `FrameAssetReference_submissionId_idx`(`submissionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `FrameMarketAsset` ADD CONSTRAINT `FrameMarketAsset_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameSubmission` ADD CONSTRAINT `FrameSubmission_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `StudioProject`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameSubmission` ADD CONSTRAINT `FrameSubmission_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameSubmission` ADD CONSTRAINT `FrameSubmission_finalAssetId_fkey` FOREIGN KEY (`finalAssetId`) REFERENCES `FrameMarketAsset`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketProduct` ADD CONSTRAINT `FrameMarketProduct_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `StudioProject`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketProduct` ADD CONSTRAINT `FrameMarketProduct_avatarFrameId_fkey` FOREIGN KEY (`avatarFrameId`) REFERENCES `AvatarFrame`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketProduct` ADD CONSTRAINT `FrameMarketProduct_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketProduct` ADD CONSTRAINT `FrameMarketProduct_activeSubmissionId_fkey` FOREIGN KEY (`activeSubmissionId`) REFERENCES `FrameSubmission`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketExchange` ADD CONSTRAINT `FrameMarketExchange_buyerId_fkey` FOREIGN KEY (`buyerId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketExchange` ADD CONSTRAINT `FrameMarketExchange_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `FrameMarketProduct`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketExchange` ADD CONSTRAINT `FrameMarketExchange_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `FrameMarketRule`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketExchange` ADD CONSTRAINT `FrameMarketExchange_ownershipId_fkey` FOREIGN KEY (`ownershipId`) REFERENCES `UserAvatarFrame`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameMarketExchange` ADD CONSTRAINT `FrameMarketExchange_pointLogId_fkey` FOREIGN KEY (`pointLogId`) REFERENCES `PointLog`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueMonth` ADD CONSTRAINT `FrameRevenueMonth_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueEntry` ADD CONSTRAINT `FrameRevenueEntry_exchangeId_fkey` FOREIGN KEY (`exchangeId`) REFERENCES `FrameMarketExchange`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueEntry` ADD CONSTRAINT `FrameRevenueEntry_monthId_fkey` FOREIGN KEY (`monthId`) REFERENCES `FrameRevenueMonth`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueEntry` ADD CONSTRAINT `FrameRevenueEntry_settlementId_fkey` FOREIGN KEY (`settlementId`) REFERENCES `FrameRevenueSettlement`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueAccount` ADD CONSTRAINT `FrameRevenueAccount_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueSettlement` ADD CONSTRAINT `FrameRevenueSettlement_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameRevenueSettlement` ADD CONSTRAINT `FrameRevenueSettlement_pointLogId_fkey` FOREIGN KEY (`pointLogId`) REFERENCES `PointLog`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameAssetReference` ADD CONSTRAINT `FrameAssetReference_assetId_fkey` FOREIGN KEY (`assetId`) REFERENCES `FrameMarketAsset`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameAssetReference` ADD CONSTRAINT `FrameAssetReference_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `StudioProject`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FrameAssetReference` ADD CONSTRAINT `FrameAssetReference_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `FrameSubmission`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Business invariants protect against negative inventory-equivalent rights and revenue over-issuance.
ALTER TABLE `FrameMarketAsset` ADD CONSTRAINT `FrameAsset_dimensions_check` CHECK (`width` > 0 AND `height` > 0 AND `width` * `height` <= 40000000 AND `bytes` > 0 AND `bytes` <= 2097152 AND (`purpose` <> 'FINAL' OR (`width` = `height` AND `width` BETWEEN 128 AND 2048)));
ALTER TABLE `FrameMarketRule` ADD CONSTRAINT `FrameRule_amounts_check` CHECK (`price30` > 0 AND `price60` > 0 AND `revenueBasisPoints` BETWEEN 0 AND 10000 AND MOD(`revenueBasisPoints`,10) = 0 AND `monthlyCapUnits` >= 0 AND `renewalHours` > 0);
ALTER TABLE `FrameMarketProduct` ADD CONSTRAINT `FrameProduct_counts_check` CHECK (`saleCount` >= 0 AND `renewalCount` BETWEEN 0 AND `saleCount`);
ALTER TABLE `FrameMarketExchange` ADD CONSTRAINT `FrameExchange_amount_check` CHECK (`amount` > 0 AND `durationDays` IN (30,60));
ALTER TABLE `FrameRevenueMonth` ADD CONSTRAINT `FrameMonth_cap_check` CHECK (`capUnits` >= 0 AND `effectiveUnits` BETWEEN 0 AND `capUnits` AND `excludedUnits` >= 0 AND `theoreticalUnits` = `effectiveUnits` + `excludedUnits`);
ALTER TABLE `FrameRevenueEntry` ADD CONSTRAINT `FrameRevenue_exact_check` CHECK (`effectiveUnits` >= 0 AND `excludedUnits` >= 0 AND `theoreticalUnits` = `effectiveUnits` + `excludedUnits`);
ALTER TABLE `FrameRevenueAccount` ADD CONSTRAINT `FrameAccount_carry_check` CHECK (`carryUnits` BETWEEN 0 AND 999 AND `lifetimePaid` >= 0);
ALTER TABLE `FrameRevenueSettlement` ADD CONSTRAINT `FrameSettlement_amounts_check` CHECK (`effectiveUnits` >= 0 AND `paidPoints` >= 0 AND `carryBefore` BETWEEN 0 AND 999 AND `carryAfter` BETWEEN 0 AND 999);
