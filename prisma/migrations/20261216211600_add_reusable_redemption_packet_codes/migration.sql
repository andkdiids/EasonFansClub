CREATE TABLE `RedemptionPacketCode` (
    `digest` CHAR(64) NOT NULL,
    `packetId` VARCHAR(191) NOT NULL,
    UNIQUE INDEX `RedemptionPacketCode_packetId_key` (`packetId`),
    PRIMARY KEY (`digest`),
    CONSTRAINT `RedemptionPacketCode_packetId_fkey` FOREIGN KEY (`packetId`) REFERENCES `RedemptionPacket` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
