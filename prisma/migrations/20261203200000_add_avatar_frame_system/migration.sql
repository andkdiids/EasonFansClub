-- ECFC_AVATAR_FRAME_SYSTEM_V1: 头像框定义、用户获得记录、活动头像框奖励。
-- 全部为新增表/新增可空列，不改写既有头像字段与历史用户资料；
-- 删除策略：AvatarFrame -> UserAvatarFrame 为 RESTRICT（有发放记录时素材不可删），
-- User 删除时级联清理个人获得记录，User.equippedAvatarFrameId 置空。

CREATE TABLE `AvatarFrame` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(500) NULL,
    `imageUrl` VARCHAR(500) NOT NULL,
    `storageKey` VARCHAR(500) NULL,
    `avatarScale` DOUBLE NOT NULL DEFAULT 1,
    `avatarOffsetX` DOUBLE NOT NULL DEFAULT 0,
    `avatarOffsetY` DOUBLE NOT NULL DEFAULT 0,
    `frameScale` DOUBLE NOT NULL DEFAULT 1,
    `status` ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `defaultValidityType` ENUM('PERMANENT', 'DAYS', 'FIXED_DATE') NOT NULL DEFAULT 'PERMANENT',
    `defaultValidityDays` INTEGER NULL,
    `defaultExpiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `AvatarFrame_status_sortOrder_idx`(`status`, `sortOrder`),
    INDEX `AvatarFrame_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `UserAvatarFrame` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `avatarFrameId` VARCHAR(191) NOT NULL,
    `sourceType` VARCHAR(32) NOT NULL,
    `sourceId` VARCHAR(191) NULL,
    `sourceLabel` VARCHAR(120) NULL,
    `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NULL,
    `status` ENUM('ACTIVE', 'EXPIRED', 'REVOKED') NOT NULL DEFAULT 'ACTIVE',
    `grantedBy` VARCHAR(191) NULL,
    `grantReason` VARCHAR(500) NULL,
    `grantKey` VARCHAR(191) NULL,
    `notifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `UserAvatarFrame_grantKey_key`(`grantKey`),
    INDEX `UserAvatarFrame_userId_status_expiresAt_idx`(`userId`, `status`, `expiresAt`),
    INDEX `UserAvatarFrame_userId_grantedAt_idx`(`userId`, `grantedAt`),
    INDEX `UserAvatarFrame_avatarFrameId_status_idx`(`avatarFrameId`, `status`),
    INDEX `UserAvatarFrame_grantedBy_createdAt_idx`(`grantedBy`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ActivityAvatarFrameReward` (
    `id` VARCHAR(191) NOT NULL,
    `activityId` VARCHAR(191) NOT NULL,
    `avatarFrameId` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `validityType` ENUM('PERMANENT', 'DAYS', 'FIXED_DATE') NOT NULL DEFAULT 'PERMANENT',
    `validityDays` INTEGER NULL,
    `expiresAt` DATETIME(3) NULL,
    `allowRepeat` BOOLEAN NOT NULL DEFAULT false,
    `grantAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ActivityAvatarFrameReward_activityId_key`(`activityId`),
    INDEX `ActivityAvatarFrameReward_avatarFrameId_idx`(`avatarFrameId`),
    INDEX `ActivityAvatarFrameReward_enabled_grantAt_idx`(`enabled`, `grantAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `User` ADD COLUMN `equippedAvatarFrameId` VARCHAR(191) NULL;

ALTER TABLE `UserAvatarFrame`
    ADD CONSTRAINT `UserAvatarFrame_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `UserAvatarFrame`
    ADD CONSTRAINT `UserAvatarFrame_avatarFrameId_fkey` FOREIGN KEY (`avatarFrameId`) REFERENCES `AvatarFrame` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `UserAvatarFrame`
    ADD CONSTRAINT `UserAvatarFrame_grantedBy_fkey` FOREIGN KEY (`grantedBy`) REFERENCES `User` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `ActivityAvatarFrameReward`
    ADD CONSTRAINT `ActivityAvatarFrameReward_activityId_fkey` FOREIGN KEY (`activityId`) REFERENCES `Activity` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `ActivityAvatarFrameReward`
    ADD CONSTRAINT `ActivityAvatarFrameReward_avatarFrameId_fkey` FOREIGN KEY (`avatarFrameId`) REFERENCES `AvatarFrame` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `User`
    ADD CONSTRAINT `User_equippedAvatarFrameId_fkey` FOREIGN KEY (`equippedAvatarFrameId`) REFERENCES `UserAvatarFrame` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
