-- Separate hidden status from the normal animation rarity. Existing receipts use their exact linked prize when available.
ALTER TABLE `PharmacyDraw` ADD COLUMN `isHiddenBadge` BOOLEAN NULL;
