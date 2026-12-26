-- Existing profiles retain their original visibility; the legacy
-- showCheckInMessages and record preference remain authoritative gates.
ALTER TABLE `UserPrivacySetting`
  ADD COLUMN `profileCheckInMessageWindow` ENUM('ALL','THREE_DAYS','ONLY_ME') NOT NULL DEFAULT 'ALL';
