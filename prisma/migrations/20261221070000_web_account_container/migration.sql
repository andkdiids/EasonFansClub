CREATE TABLE `WebAccountContainer` (
    `id` VARCHAR(191) NOT NULL,
    `handleDigest` CHAR(64) NOT NULL,
    `activeSlotId` VARCHAR(191) NULL,
    `generation` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    UNIQUE INDEX `WebAccountContainer_handleDigest_key`(`handleDigest`),
    INDEX `WebAccountContainer_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `WebAccountSlot` (
    `id` VARCHAR(191) NOT NULL,
    `containerId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `authenticatedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `lastUsedAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    INDEX `WebAccountSlot_userId_idx`(`userId`),
    INDEX `WebAccountSlot_expiresAt_idx`(`expiresAt`),
    UNIQUE INDEX `WebAccountSlot_containerId_userId_key`(`containerId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `WebAccountSlot` ADD CONSTRAINT `WebAccountSlot_containerId_fkey` FOREIGN KEY (`containerId`) REFERENCES `WebAccountContainer`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `WebAccountSlot` ADD CONSTRAINT `WebAccountSlot_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
