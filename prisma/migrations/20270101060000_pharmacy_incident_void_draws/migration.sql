-- Preserve original receipts and request-id uniqueness while separating voided ranking ordinals.
ALTER TABLE `PharmacyDraw`
  ADD COLUMN `rankingNamespace` VARCHAR(64) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN `voidedAt` DATETIME(3) NULL,
  ADD COLUMN `voidReason` VARCHAR(64) NULL,
  ADD UNIQUE INDEX `PharmacyDraw_ranking_active_namespace_key`(`userId`, `campaignId`, `rankingOrdinal`, `rankingNamespace`),
  DROP INDEX `PharmacyDraw_userId_campaignId_rankingOrdinal_key`;
ALTER TABLE `PharmacyRankingDrawBatch`
  ADD COLUMN `rankingNamespace` VARCHAR(64) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN `voidedAt` DATETIME(3) NULL,
  ADD COLUMN `voidReason` VARCHAR(64) NULL,
  ADD UNIQUE INDEX `PharmacyRankingDrawBatch_namespace_key`(`userId`, `campaignId`, `firstOrdinal`, `rankingNamespace`),
  DROP INDEX `PharmacyRankingDrawBatch_order_key`;
ALTER TABLE `PharmacyRecycleLog`
  ADD COLUMN `voidedAt` DATETIME(3) NULL,
  ADD COLUMN `voidReason` VARCHAR(64) NULL;
