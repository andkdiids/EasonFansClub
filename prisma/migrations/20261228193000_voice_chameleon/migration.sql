ALTER TABLE `VoiceCommentResource`
  ADD COLUMN `chameleonEffectId` VARCHAR(40) NULL,
  ADD COLUMN `chameleonEffectVersion` INTEGER NULL,
  ADD COLUMN `chameleonEffectName` VARCHAR(24) NULL,
  ADD COLUMN `chameleonSourceMs` INTEGER NULL,
  ADD INDEX `VoiceCommentResource_chameleonEffectId_attachedAt_idx`(`chameleonEffectId`, `attachedAt`);

CREATE TABLE `ChameleonVoiceConfig` (
  `id` VARCHAR(191) NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `policy` JSON NOT NULL,
  `updatedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ChameleonVoiceProcessingEvent` (
  `id` VARCHAR(191) NOT NULL,
  `ownerId` VARCHAR(191) NOT NULL,
  `requestKey` VARCHAR(100) NOT NULL,
  `effectId` VARCHAR(40) NOT NULL,
  `effectVersion` INTEGER NOT NULL,
  `succeeded` BOOLEAN NOT NULL,
  `processingMs` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `ChameleonVoiceProcessingEvent_ownerId_requestKey_key`(`ownerId`, `requestKey`),
  INDEX `ChameleonVoiceProcessingEvent_createdAt_effectId_idx`(`createdAt`, `effectId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;