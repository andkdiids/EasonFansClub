CREATE TABLE `SpecialPrescriptionReservation` (
  `userId` VARCHAR(191) NOT NULL,
  `dateKey` VARCHAR(10) NOT NULL,
  `revision` INTEGER NOT NULL,
  `points` INTEGER NOT NULL,
  `songId` VARCHAR(191) NULL,
  `lyricId` VARCHAR(191) NULL,
  `lyricText` VARCHAR(191) NULL,
  `songTitle` VARCHAR(191) NULL,
  `albumTitle` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`userId`, `dateKey`, `revision`),
  INDEX `SpecialPrescriptionReservation_dateKey_idx` (`dateKey`),
  CONSTRAINT `SpecialPrescriptionReservation_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
