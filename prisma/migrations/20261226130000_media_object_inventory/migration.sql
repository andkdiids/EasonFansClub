-- CreateTable
CREATE TABLE `MediaObjectInventory` (
    `id` CHAR(64) NOT NULL,
    `familyId` CHAR(36) NOT NULL,
    `backend` VARCHAR(16) NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `region` VARCHAR(64) NOT NULL,
    `objectKey` TEXT NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `bytes` INTEGER NOT NULL,
    `contentType` VARCHAR(128) NOT NULL,
    `producer` VARCHAR(32) NOT NULL,
    `role` VARCHAR(24) NOT NULL,
    `observedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MediaObjectInventory_producer_observedAt_idx`(`producer`, `observedAt`),
    UNIQUE INDEX `MediaObjectInventory_familyId_role_key`(`familyId`, `role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
