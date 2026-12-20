-- Visual-only configuration and immutable, nullable draw-display snapshots.
ALTER TABLE `PharmacyCampaign` ADD COLUMN `cdVisual` JSON NULL;
ALTER TABLE `PharmacyDraw`
    ADD COLUMN `badgeMotion` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `badgeSerial` VARCHAR(64) NULL,
    ADD COLUMN `animationRarity` VARCHAR(8) NULL;
