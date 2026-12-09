-- Separate from day/night, entertainment and daily prescription display preferences.
ALTER TABLE `UserDisplayPreference` ADD COLUMN `decoration` JSON NULL;
