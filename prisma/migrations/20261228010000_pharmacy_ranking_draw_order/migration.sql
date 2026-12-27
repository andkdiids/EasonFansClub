-- Additive, dark capture of authoritative committed single-result order. No existing data rewrite.
ALTER TABLE `PharmacyDraw` ADD COLUMN `rankingOrdinal` INTEGER NULL,
  ADD UNIQUE INDEX `PharmacyDraw_userId_campaignId_rankingOrdinal_key`(`userId`, `campaignId`, `rankingOrdinal`);

CREATE TABLE `PharmacyRankingDrawBatch` (
  `id` VARCHAR(191) NOT NULL,
  `campaignId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `firstOrdinal` INTEGER NOT NULL,
  `drawCount` INTEGER NOT NULL,
  `drawIds` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `processedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `PharmacyRankingDrawBatch_order_key`(`userId`, `campaignId`, `firstOrdinal`),
  INDEX `PharmacyRankingDrawBatch_pending_idx`(`processedAt`, `createdAt`),
  INDEX `PharmacyRankingDrawBatch_campaignId_idx`(`campaignId`),
  CONSTRAINT `PharmacyRankingDrawBatch_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `PharmacyCampaign`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `PharmacyRankingDrawBatch_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
