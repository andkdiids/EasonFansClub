ALTER TABLE `GuessSongPlaybackPreparation`
    ADD COLUMN `stallObservedAt` DATETIME(3) NULL,
    ADD COLUMN `stallCreditedAt` DATETIME(3) NULL;
