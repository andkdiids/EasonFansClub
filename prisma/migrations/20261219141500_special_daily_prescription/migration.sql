CREATE TABLE `SpecialPrescriptionDay` (
  `dateKey` VARCHAR(10) NOT NULL,
  `revision` INTEGER NOT NULL DEFAULT 0,
  `name` VARCHAR(120) NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `songMode` VARCHAR(12) NOT NULL DEFAULT 'DEFAULT',
  `songIds` JSON NOT NULL,
  `feeMode` VARCHAR(12) NOT NULL DEFAULT 'DEFAULT',
  `minimum` INTEGER NULL,
  `maximum` INTEGER NULL,
  `lockedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `updatedBy` VARCHAR(191) NULL,
  PRIMARY KEY (`dateKey`),
  INDEX `SpecialPrescriptionDay_revision_dateKey_idx` (`revision`, `dateKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `EntertainmentDailyDraw`
  ADD COLUMN `specialRevision` INTEGER NULL,
  ADD COLUMN `specialSongMode` VARCHAR(12) NULL,
  ADD COLUMN `specialFeeMode` VARCHAR(12) NULL,
  ADD COLUMN `specialSongId` VARCHAR(191) NULL,
  ADD INDEX `EntertainmentDailyDraw_dateKey_specialRevision_specialSongId_idx` (`dateKey`, `specialRevision`, `specialSongId`);
