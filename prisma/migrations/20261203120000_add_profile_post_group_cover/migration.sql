-- V1.2: 个人主页帖子合集封面。仅新增一个可空列与索引，不修改历史合集、帖子归属或任何数据。
ALTER TABLE `UserPostGroup`
    ADD COLUMN `coverPostId` VARCHAR(191) NULL,
    ADD INDEX `UserPostGroup_coverPostId_idx` (`coverPostId`);

ALTER TABLE `UserPostGroup`
    ADD CONSTRAINT `UserPostGroup_coverPostId_fkey` FOREIGN KEY (`coverPostId`) REFERENCES `Post` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
