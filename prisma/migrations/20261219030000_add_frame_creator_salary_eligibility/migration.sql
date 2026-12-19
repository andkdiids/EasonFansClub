-- Eligibility history starts with a deliberate baseline after all writers are updated.
CREATE TABLE `FrameSalaryEligibilityTracking` (
  `id` INTEGER NOT NULL,
  `coveredFrom` DATETIME(3) NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `FrameSalaryEligibilityTracking` (`id`, `coveredFrom`) VALUES (1, NULL);

-- No foreign keys: an exclusion event remains usable for historical settlement
-- even if a source project or product is deleted in a later lifecycle.
CREATE TABLE `FrameSalaryEligibilityEvent` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `projectId` VARCHAR(191) NOT NULL,
  `creatorId` VARCHAR(191) NOT NULL,
  `eligible` BOOLEAN NOT NULL,
  `invalidDuplicate` BOOLEAN NOT NULL DEFAULT FALSE,
  `effectiveAt` DATETIME(3) NOT NULL,
  INDEX `FrameSalaryEligibilityEvent_projectId_effectiveAt_id_idx` (`projectId`, `effectiveAt`, `id`),
  INDEX `FrameSalaryEligibilityEvent_creatorId_effectiveAt_idx` (`creatorId`, `effectiveAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
