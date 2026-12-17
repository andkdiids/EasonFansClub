CREATE TABLE `RedemptionPacketAttempt` (
    `packetId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `requestKey` VARCHAR(64) NOT NULL,
    `attemptCount` INTEGER NOT NULL DEFAULT 0,
    `windowStartedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`packetId`, `userId`),
    CONSTRAINT `RedemptionPacketAttempt_packetId_fkey` FOREIGN KEY (`packetId`) REFERENCES `RedemptionPacket` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
