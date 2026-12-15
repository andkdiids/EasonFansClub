-- CreateTable
CREATE TABLE `BadgeSerialEdition` (
    `badgeId` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `kind` ENUM('TIMED', 'LIMITED') NOT NULL,
    `total` INTEGER UNSIGNED NULL,
    `digits` TINYINT UNSIGNED NOT NULL,
    `method` ENUM('SEQUENTIAL', 'RANDOM', 'MANUAL') NOT NULL,
    `randomCeiling` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`badgeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BadgeSerialSlot` (
    `badgeId` VARCHAR(191) NOT NULL,
    `serial` INTEGER UNSIGNED NOT NULL,
    `ownerKey` CHAR(64) NULL,
    `currentUserBadgeId` VARCHAR(191) NULL,
    `assignedMethod` ENUM('SEQUENTIAL', 'RANDOM', 'MANUAL') NULL,
    `firstObtainedAt` DATETIME(3) NULL,
    `reservedAt` DATETIME(3) NULL,
    `assignedAt` DATETIME(3) NULL,

    UNIQUE INDEX `BadgeSerialSlot_currentUserBadgeId_key`(`currentUserBadgeId`),
    INDEX `BadgeSerialSlot_badgeId_assignedAt_serial_idx`(`badgeId`, `assignedAt`, `serial`),
    UNIQUE INDEX `BadgeSerialSlot_badgeId_ownerKey_key`(`badgeId`, `ownerKey`),
    PRIMARY KEY (`badgeId`, `serial`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `BadgeSerialEdition` ADD CONSTRAINT `BadgeSerialEdition_badgeId_fkey` FOREIGN KEY (`badgeId`) REFERENCES `Badge`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BadgeSerialSlot` ADD CONSTRAINT `BadgeSerialSlot_badgeId_fkey` FOREIGN KEY (`badgeId`) REFERENCES `BadgeSerialEdition`(`badgeId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BadgeSerialSlot` ADD CONSTRAINT `BadgeSerialSlot_currentUserBadgeId_fkey` FOREIGN KEY (`currentUserBadgeId`) REFERENCES `UserBadge`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
