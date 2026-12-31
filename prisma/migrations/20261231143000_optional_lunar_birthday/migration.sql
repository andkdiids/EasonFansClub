-- Optional lunar birthday is separate from Gregorian birthday and rewards.
ALTER TABLE `User` ADD COLUMN `lunarBirthMonth` INTEGER NULL,
    ADD COLUMN `lunarBirthDay` INTEGER NULL,
    ADD COLUMN `lunarBirthIsLeap` BOOLEAN NULL;
CREATE INDEX `User_lunarBirthMonth_lunarBirthDay_lunarBirthIsLeap_idx` ON `User`(`lunarBirthMonth`, `lunarBirthDay`, `lunarBirthIsLeap`);
