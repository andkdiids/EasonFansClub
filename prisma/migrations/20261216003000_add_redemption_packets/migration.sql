-- Additive: ordinary codes and historical records keep their existing schema and keys.
CREATE TABLE `RedemptionPacket` (
  `id` VARCHAR(191) NOT NULL,
  `digest` CHAR(64) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `description` TEXT NULL,
  `coverUrl` VARCHAR(500) NULL,
  `theme` VARCHAR(32) NOT NULL,
  `blessing` VARCHAR(120) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  `startsAt` DATETIME(3) NOT NULL,
  `endsAt` DATETIME(3) NOT NULL,
  `totalSlots` INTEGER NOT NULL,
  `perUser` INTEGER NOT NULL DEFAULT 1,
  `claimedSlots` INTEGER NOT NULL DEFAULT 0,
  `claimedUsers` INTEGER NOT NULL DEFAULT 0,
  `totalBudget` INTEGER NOT NULL DEFAULT 0,
  `remainingBudget` INTEGER NOT NULL DEFAULT 0,
  `minimumPoints` INTEGER NOT NULL DEFAULT 0,
  `maximumPoints` INTEGER NOT NULL DEFAULT 0,
  `fixedReward` JSON NULL,
  `publicClaim` BOOLEAN NOT NULL DEFAULT true,
  `showClaims` BOOLEAN NOT NULL DEFAULT false,
  `showRemaining` BOOLEAN NOT NULL DEFAULT true,
  `allowEarlyEnd` BOOLEAN NOT NULL DEFAULT false,
  `createdById` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `RedemptionPacket_digest_key` (`digest`),
  INDEX `RedemptionPacket_status_startsAt_endsAt_idx` (`status`, `startsAt`, `endsAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `RedemptionPacketEligibleUser` (
  `packetId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`packetId`, `userId`),
  CONSTRAINT `RedemptionPacketEligibleUser_packetId_fkey` FOREIGN KEY (`packetId`) REFERENCES `RedemptionPacket`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `RedemptionPacketClaim` (
  `id` VARCHAR(191) NOT NULL,
  `packetId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `slot` INTEGER NOT NULL,
  `claimNumber` INTEGER NOT NULL,
  `requestKey` VARCHAR(64) NOT NULL,
  `rewardSnapshot` JSON NOT NULL,
  `journal` JSON NOT NULL,
  `pointsAmount` INTEGER NOT NULL DEFAULT 0,
  `status` VARCHAR(16) NOT NULL DEFAULT 'GRANTED',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `RedemptionPacketClaim_packetId_slot_key` (`packetId`, `slot`),
  UNIQUE INDEX `RedemptionPacketClaim_user_number_key` (`packetId`, `userId`, `claimNumber`),
  UNIQUE INDEX `RedemptionPacketClaim_user_request_key` (`packetId`, `userId`, `requestKey`),
  INDEX `RedemptionPacketClaim_userId_createdAt_idx` (`userId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `RedemptionPacketClaim_packetId_fkey` FOREIGN KEY (`packetId`) REFERENCES `RedemptionPacket`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;



CREATE TABLE `RedemptionPacketFailure` (
  `packetId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `requestKey` VARCHAR(64) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`packetId`, `userId`, `requestKey`),
  CONSTRAINT `RedemptionPacketFailure_packetId_fkey` FOREIGN KEY (`packetId`) REFERENCES `RedemptionPacket`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
