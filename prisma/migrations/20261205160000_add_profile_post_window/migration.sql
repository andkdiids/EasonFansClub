-- Existing rows and inserts by older clients retain unrestricted time scope.
ALTER TABLE `UserPrivacySetting`
  ADD COLUMN `profilePostWindow` ENUM('ALL', 'SIX_MONTHS', 'THREE_MONTHS', 'ONE_MONTH', 'THREE_DAYS', 'ONLY_ME') NOT NULL DEFAULT 'ALL';
