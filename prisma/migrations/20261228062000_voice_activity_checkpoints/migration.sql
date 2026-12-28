-- CreateTable
CREATE TABLE `VoiceActivityCheckpoint` (
    `userId` VARCHAR(191) NOT NULL,
    `dayKey` CHAR(10) NOT NULL,
    `ruleHash` CHAR(64) NOT NULL,
    `everEarned` BOOLEAN NOT NULL,
    `active` BOOLEAN NOT NULL,
    `unrepairedDays` INTEGER NOT NULL,
    `recoveryProgress` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`, `dayKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceActivityExemptionApplication` (
    `exemptionId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(24) NOT NULL,
    `reason` VARCHAR(80) NULL,
    `evaluatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `VoiceActivityExemptionApplication_userId_status_idx`(`userId`, `status`),
    PRIMARY KEY (`exemptionId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `VoiceActivityCheckpoint` ADD CONSTRAINT `VoiceActivityCheckpoint_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceActivityExemptionApplication` ADD CONSTRAINT `VoiceActivityExemptionApplication_exemptionId_fkey` FOREIGN KEY (`exemptionId`) REFERENCES `VoiceActivityExemption`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceActivityExemptionApplication` ADD CONSTRAINT `VoiceActivityExemptionApplication_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
