-- Nullable columns preserve historical claims and keep old readers compatible.
ALTER TABLE `RedemptionPacketClaim`
    ADD COLUMN `rewardGroupKey` VARCHAR(64) NULL,
    ADD COLUMN `groupLucky` BOOLEAN NULL,
    ADD INDEX `RedemptionPacketClaim_group_idx`(`packetId`, `rewardGroupKey`),
    ADD INDEX `RedemptionPacketClaim_lucky_idx`(`packetId`, `groupLucky`, `slot`);
