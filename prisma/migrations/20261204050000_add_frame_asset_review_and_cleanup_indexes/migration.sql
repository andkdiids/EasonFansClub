-- Nullable advisory metadata does not alter existing material bytes or ownership.
ALTER TABLE `FrameMarketAsset` ADD COLUMN `perceptualHash` CHAR(16) NULL;
CREATE INDEX `FrameMarketAsset_purpose_createdAt_idx` ON `FrameMarketAsset`(`purpose`,`createdAt`);
CREATE INDEX `FrameMarketAsset_createdAt_idx` ON `FrameMarketAsset`(`createdAt`);
