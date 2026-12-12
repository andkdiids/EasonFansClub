-- Additive enum value appended after the original ordinals. Do not write EXPERIENCE rows until all consumers can read them.
ALTER TABLE `TopicActivityRewardGrant` MODIFY COLUMN `kind` ENUM('POINTS', 'BADGE', 'EXPERIENCE') NOT NULL;
