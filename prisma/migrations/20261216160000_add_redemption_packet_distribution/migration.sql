CREATE TABLE `RedemptionPacketDistribution` (
  `packetId` VARCHAR(191) NOT NULL,
  `amounts` JSON NOT NULL,
  PRIMARY KEY (`packetId`),
  CONSTRAINT `RedemptionPacketDistribution_packetId_fkey` FOREIGN KEY (`packetId`)
    REFERENCES `RedemptionPacket` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
