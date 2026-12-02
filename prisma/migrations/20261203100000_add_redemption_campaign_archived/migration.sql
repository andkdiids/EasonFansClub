-- V1.2: 兑换码活动安全归档。新增 ARCHIVED 状态，用于已有兑换码或兑换记录的活动删除请求。
-- 物理删除仅用于没有任何兑换码和兑换记录的活动；历史记录与奖品快照一律保留。
ALTER TABLE `RedemptionCampaign`
  MODIFY `status` ENUM('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED', 'ARCHIVED') NOT NULL DEFAULT 'DRAFT';
