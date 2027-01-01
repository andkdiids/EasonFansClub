-- Default-off per-activity option, preserving every existing registration ID.
ALTER TABLE `Activity` ADD COLUMN `allowReregistration` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `ActivityRegistration`
  ADD COLUMN `registrationAttempt` INTEGER NOT NULL DEFAULT 1,
  ADD UNIQUE INDEX `ActivityRegistration_activityId_userId_attempt_key`(`activityId`, `userId`, `registrationAttempt`),
  DROP INDEX `ActivityRegistration_activityId_userId_key`;