-- CreateTable
CREATE TABLE `VoiceCommentConfig` (
    `id` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `activatedAt` DATETIME(3) NULL,
    `policy` JSON NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoicePermissionState` (
    `userId` VARCHAR(191) NOT NULL,
    `registeredDays` INTEGER NOT NULL DEFAULT 0,
    `historicalLongestCheckin` INTEGER NOT NULL DEFAULT 0,
    `longQualificationSeconds` INTEGER NOT NULL DEFAULT 0,
    `longQualificationStage` INTEGER NOT NULL DEFAULT 0,
    `highestUnlockedSeconds` INTEGER NOT NULL DEFAULT 0,
    `currentSeconds` INTEGER NOT NULL DEFAULT 0,
    `currentTaskStreak` INTEGER NOT NULL DEFAULT 0,
    `taskStreakExact` BOOLEAN NOT NULL DEFAULT false,
    `advancedEverEarned` BOOLEAN NOT NULL DEFAULT false,
    `finalizedEverEarned` BOOLEAN NOT NULL DEFAULT false,
    `finalizedActive` BOOLEAN NOT NULL DEFAULT false,
    `finalizedUnrepairedDays` INTEGER NOT NULL DEFAULT 0,
    `finalizedRecoveryProgress` INTEGER NOT NULL DEFAULT 0,
    `advancedActive` BOOLEAN NOT NULL DEFAULT false,
    `unrepairedDays` INTEGER NOT NULL DEFAULT 0,
    `recoveryProgress` INTEGER NOT NULL DEFAULT 0,
    `lastProcessedDay` CHAR(10) NULL,
    `historyEvidence` VARCHAR(24) NOT NULL DEFAULT 'UNVERIFIED',
    `sourceCheckinCount` INTEGER NOT NULL DEFAULT 0,
    `sourceCheckinLatest` DATETIME(3) NULL,
    `policyVersion` INTEGER NOT NULL DEFAULT 1,
    `effectiveViolationCount` INTEGER NOT NULL DEFAULT 0,
    `counterEpoch` INTEGER NOT NULL DEFAULT 1,
    `restrictionOrdinal` INTEGER NOT NULL DEFAULT 0,
    `penaltyStartsAt` DATETIME(3) NULL,
    `penaltyEndsAt` DATETIME(3) NULL,
    `penaltyPermanent` BOOLEAN NOT NULL DEFAULT false,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `VoicePermissionState_currentSeconds_advancedActive_idx`(`currentSeconds`, `advancedActive`),
    INDEX `VoicePermissionState_penaltyPermanent_penaltyEndsAt_idx`(`penaltyPermanent`, `penaltyEndsAt`),
    INDEX `VoicePermissionState_historyEvidence_updatedAt_idx`(`historyEvidence`, `updatedAt`),
    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceCommentResource` (
    `id` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `postId` VARCHAR(191) NOT NULL,
    `replyId` VARCHAR(191) NULL,
    `originalReplyId` VARCHAR(191) NULL,
    `clientRequestKey` VARCHAR(100) NOT NULL,
    `state` VARCHAR(24) NOT NULL DEFAULT 'STAGED',
    `storageKey` VARCHAR(191) NULL,
    `sha256` CHAR(64) NULL,
    `durationMs` INTEGER NULL,
    `fileSize` INTEGER NULL,
    `mimeType` VARCHAR(100) NULL,
    `codec` VARCHAR(32) NULL,
    `waveform` JSON NULL,
    `verifiedAt` DATETIME(3) NULL,
    `attachedAt` DATETIME(3) NULL,
    `expiresAt` DATETIME(3) NULL,
    `publicRevokedAt` DATETIME(3) NULL,
    `transcriptionStatus` VARCHAR(24) NOT NULL DEFAULT 'DISABLED',
    `transcriptionVersion` INTEGER NOT NULL DEFAULT 1,
    `transcriptionText` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VoiceCommentResource_replyId_key`(`replyId`),
    UNIQUE INDEX `VoiceCommentResource_storageKey_key`(`storageKey`),
    INDEX `VoiceCommentResource_ownerId_state_createdAt_idx`(`ownerId`, `state`, `createdAt`),
    INDEX `VoiceCommentResource_postId_state_idx`(`postId`, `state`),
    INDEX `VoiceCommentResource_state_expiresAt_idx`(`state`, `expiresAt`),
    INDEX `VoiceCommentResource_transcriptionStatus_updatedAt_idx`(`transcriptionStatus`, `updatedAt`),
    UNIQUE INDEX `VoiceCommentResource_ownerId_clientRequestKey_key`(`ownerId`, `clientRequestKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceReportCase` (
    `id` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NOT NULL,
    `originalReplyId` VARCHAR(191) NOT NULL,
    `originalPostId` VARCHAR(191) NOT NULL,
    `subjectUserId` VARCHAR(191) NOT NULL,
    `subjectUid` INTEGER NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `reportCount` INTEGER NOT NULL DEFAULT 0,
    `temporarilyHiddenAt` DATETIME(3) NULL,
    `temporaryHideActorId` VARCHAR(191) NULL,
    `decisionAt` DATETIME(3) NULL,
    `moderatorId` VARCHAR(191) NULL,
    `decisionReason` TEXT NULL,
    `evidenceStorageKey` VARCHAR(191) NULL,
    `evidenceSha256` CHAR(64) NOT NULL,
    `evidenceContext` JSON NULL,
    `evidenceExpiresAt` DATETIME(3) NULL,
    `evidencePurgedAt` DATETIME(3) NULL,
    `firstReportedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastReportedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VoiceReportCase_resourceId_key`(`resourceId`),
    INDEX `VoiceReportCase_status_lastReportedAt_idx`(`status`, `lastReportedAt`),
    INDEX `VoiceReportCase_subjectUserId_status_idx`(`subjectUserId`, `status`),
    INDEX `VoiceReportCase_evidenceExpiresAt_evidencePurgedAt_idx`(`evidenceExpiresAt`, `evidencePurgedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceReport` (
    `id` VARCHAR(191) NOT NULL,
    `caseId` VARCHAR(191) NOT NULL,
    `reporterId` VARCHAR(191) NOT NULL,
    `reasonCode` VARCHAR(32) NOT NULL,
    `description` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `VoiceReport_reporterId_createdAt_idx`(`reporterId`, `createdAt`),
    INDEX `VoiceReport_caseId_createdAt_idx`(`caseId`, `createdAt`),
    UNIQUE INDEX `VoiceReport_caseId_reporterId_key`(`caseId`, `reporterId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceRestrictionEvent` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `caseId` VARCHAR(191) NULL,
    `resourceId` VARCHAR(191) NULL,
    `relatedEventId` VARCHAR(191) NULL,
    `kind` VARCHAR(24) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `counterEpoch` INTEGER NOT NULL,
    `effectiveCount` INTEGER NOT NULL,
    `permanent` BOOLEAN NOT NULL DEFAULT false,
    `penaltyStartsAt` DATETIME(3) NULL,
    `penaltyEndsAt` DATETIME(3) NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `reason` TEXT NOT NULL,
    `beforeState` JSON NOT NULL,
    `afterState` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `VoiceRestrictionEvent_userId_counterEpoch_kind_idx`(`userId`, `counterEpoch`, `kind`),
    INDEX `VoiceRestrictionEvent_resourceId_kind_idx`(`resourceId`, `kind`),
    UNIQUE INDEX `VoiceRestrictionEvent_userId_ordinal_key`(`userId`, `ordinal`),
    UNIQUE INDEX `VoiceRestrictionEvent_caseId_kind_key`(`caseId`, `kind`),
    UNIQUE INDEX `VoiceRestrictionEvent_relatedEventId_kind_key`(`relatedEventId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceActivityExemption` (
    `id` VARCHAR(191) NOT NULL,
    `dateKey` CHAR(10) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `reason` TEXT NOT NULL,
    `operatorId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `revokedById` VARCHAR(191) NULL,
    `revokeReason` TEXT NULL,

    INDEX `VoiceActivityExemption_userId_dateKey_revokedAt_idx`(`userId`, `dateKey`, `revokedAt`),
    UNIQUE INDEX `VoiceActivityExemption_dateKey_scopeKey_key`(`dateKey`, `scopeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceNoticeOutbox` (
    `id` VARCHAR(191) NOT NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `recipientId` VARCHAR(191) NOT NULL,
    `eventType` VARCHAR(48) NOT NULL,
    `payload` JSON NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `VoiceNoticeOutbox_dedupeKey_key`(`dedupeKey`),
    INDEX `VoiceNoticeOutbox_processedAt_nextAttemptAt_idx`(`processedAt`, `nextAttemptAt`),
    INDEX `VoiceNoticeOutbox_recipientId_createdAt_idx`(`recipientId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoicePlaybackEvent` (
    `id` VARCHAR(191) NOT NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NOT NULL,
    `listenerId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `VoicePlaybackEvent_dedupeKey_key`(`dedupeKey`),
    INDEX `VoicePlaybackEvent_createdAt_resourceId_idx`(`createdAt`, `resourceId`),
    INDEX `VoicePlaybackEvent_resourceId_createdAt_idx`(`resourceId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceTranscriptionAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `attempt` INTEGER NOT NULL,
    `status` VARCHAR(24) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,
    `errorCode` VARCHAR(80) NULL,

    INDEX `VoiceTranscriptionAttempt_createdAt_status_idx`(`createdAt`, `status`),
    UNIQUE INDEX `VoiceTranscriptionAttempt_resourceId_version_attempt_key`(`resourceId`, `version`, `attempt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `VoicePermissionState` ADD CONSTRAINT `VoicePermissionState_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceCommentResource` ADD CONSTRAINT `VoiceCommentResource_replyId_fkey` FOREIGN KEY (`replyId`) REFERENCES `Reply`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceReportCase` ADD CONSTRAINT `VoiceReportCase_resourceId_fkey` FOREIGN KEY (`resourceId`) REFERENCES `VoiceCommentResource`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceReport` ADD CONSTRAINT `VoiceReport_caseId_fkey` FOREIGN KEY (`caseId`) REFERENCES `VoiceReportCase`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceRestrictionEvent` ADD CONSTRAINT `VoiceRestrictionEvent_caseId_fkey` FOREIGN KEY (`caseId`) REFERENCES `VoiceReportCase`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoicePlaybackEvent` ADD CONSTRAINT `VoicePlaybackEvent_resourceId_fkey` FOREIGN KEY (`resourceId`) REFERENCES `VoiceCommentResource`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceTranscriptionAttempt` ADD CONSTRAINT `VoiceTranscriptionAttempt_resourceId_fkey` FOREIGN KEY (`resourceId`) REFERENCES `VoiceCommentResource`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
