-- CreateTable
CREATE TABLE `ShunExclusiveChallenge` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `requestKey` VARCHAR(64) NOT NULL,
    `kind` ENUM('GUESS_AFFECTION', 'TRUST') NOT NULL,
    `status` ENUM('WAITING', 'SETTLED', 'TIMED_OUT', 'CANCELLED') NOT NULL DEFAULT 'WAITING',
    `day` CHAR(10) NOT NULL,
    `round` INTEGER NOT NULL DEFAULT 1,
    `actorChoice` VARCHAR(12) NULL,
    `targetChoice` VARCHAR(12) NULL,
    `initialChoice` VARCHAR(12) NOT NULL,
    `actorHold` INTEGER NOT NULL,
    `targetHold` INTEGER NOT NULL,
    `actorDelta` INTEGER NULL,
    `targetDelta` INTEGER NULL,
    `subsidy` INTEGER NULL,
    `usedExtra` BOOLEAN NOT NULL DEFAULT false,
    `attemptRefunded` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NOT NULL,
    `retryAvailableAt` DATETIME(3) NOT NULL,
    `retryAttempts` INTEGER NOT NULL DEFAULT 0,
    `settledAt` DATETIME(3) NULL,

    INDEX `ShunExclusiveChallenge_actorId_day_attemptRefunded_idx`(`actorId`, `day`, `attemptRefunded`),
    INDEX `ShunExclusiveChallenge_targetId_day_kind_status_idx`(`targetId`, `day`, `kind`, `status`),
    INDEX `ShunExclusiveChallenge_actorId_createdAt_id_idx`(`actorId`, `createdAt`, `id`),
    INDEX `ShunExclusiveChallenge_targetId_createdAt_id_idx`(`targetId`, `createdAt`, `id`),
    INDEX `ShunExclusiveChallenge_status_expiresAt_id_idx`(`status`, `expiresAt`, `id`),
    INDEX `ShunExclusiveChallenge_status_retryAvailableAt_id_idx`(`status`, `retryAvailableAt`, `id`),
    INDEX `ShunExclusiveChallenge_actorId_status_idx`(`actorId`, `status`),
    INDEX `ShunExclusiveChallenge_targetId_status_idx`(`targetId`, `status`),
    UNIQUE INDEX `ShunExclusiveChallenge_actorId_requestKey_key`(`actorId`, `requestKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ShunExclusiveChallenge` ADD CONSTRAINT `ShunExclusiveChallenge_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShunExclusiveChallenge` ADD CONSTRAINT `ShunExclusiveChallenge_targetId_fkey` FOREIGN KEY (`targetId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE `ShunDefenseReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(36) NOT NULL,
    `day` CHAR(10) NOT NULL,
    `reflected` INTEGER NOT NULL,
    `attackCodes` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `ShunDefenseReceipt_actorId_requestId_key`(`actorId`, `requestId`),
    INDEX `ShunDefenseReceipt_actorId_day_targetId_idx`(`actorId`, `day`, `targetId`),
    INDEX `ShunDefenseReceipt_actorId_createdAt_id_idx`(`actorId`, `createdAt`, `id`),
    INDEX `ShunDefenseReceipt_targetId_createdAt_id_idx`(`targetId`, `createdAt`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ShunEscrowMovement` (
    `id` VARCHAR(191) NOT NULL,
    `challengeId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `stake` INTEGER NOT NULL,
    `netDelta` INTEGER NOT NULL,
    `availableBefore` INTEGER NOT NULL,
    `availableAfter` INTEGER NOT NULL,
    `heldBefore` INTEGER NOT NULL,
    `heldAfter` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `ShunEscrowMovement_challengeId_userId_kind_key`(`challengeId`, `userId`, `kind`),
    INDEX `ShunEscrowMovement_userId_createdAt_id_idx`(`userId`, `createdAt`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Phase A created the release headroom column; never repeat that ALTER here.
-- Enforced CHECK would require a full table copy in MySQL 8. The guards below
-- use a single-statement trigger so the same migration works in the mysql
-- CLI and Prisma. Invalid JSON is evaluated only on an invalid balance and
-- raises a SQL error even in a permissive session (no silent truncation).
CREATE TRIGGER `User_guard_shun_headroom_insert` BEFORE INSERT ON `User` FOR EACH ROW
SET NEW.shunEscrowHeadroom = CASE
  WHEN NEW.shunEscrowHeadroom >= 0 AND NEW.points + NEW.shunEscrowHeadroom <= 2147483647
    THEN NEW.shunEscrowHeadroom
  ELSE JSON_EXTRACT(CONCAT('SHUN_ESCROW_HEADROOM_VIOLATION:', NEW.shunEscrowHeadroom), '$')
END;

CREATE TRIGGER `User_guard_shun_headroom_update` BEFORE UPDATE ON `User` FOR EACH ROW
SET NEW.shunEscrowHeadroom = CASE
  WHEN NEW.shunEscrowHeadroom >= 0 AND NEW.points + NEW.shunEscrowHeadroom <= 2147483647
    THEN NEW.shunEscrowHeadroom
  ELSE JSON_EXTRACT(CONCAT('SHUN_ESCROW_HEADROOM_VIOLATION:', NEW.shunEscrowHeadroom), '$')
END;
