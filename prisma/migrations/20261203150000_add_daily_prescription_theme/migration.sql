-- DAILY_PRESCRIPTION_THEME_SELECTOR_V1_1: Web 每日处方默认款式偏好。
-- 仅新增一张按用户唯一的偏好表；默认 CLASSIC 保证历史用户与新用户行为不变，
-- 不修改每日处方记录、编号、奖励或挂号费流水，App 端忽略该表。

CREATE TABLE `UserDisplayPreference` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `dailyPrescriptionTheme` ENUM('CLASSIC', 'CLINIC_MINIMAL') NOT NULL DEFAULT 'CLASSIC',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `UserDisplayPreference_userId_key`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `UserDisplayPreference`
    ADD CONSTRAINT `UserDisplayPreference_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
