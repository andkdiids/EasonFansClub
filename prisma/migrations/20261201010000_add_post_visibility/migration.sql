-- Post-level audience control. Existing rows remain public by default.
ALTER TABLE `Post`
  ADD COLUMN `visibility` ENUM('PUBLIC', 'PRIVATE') NOT NULL DEFAULT 'PUBLIC';

CREATE INDEX `Post_authorId_visibility_isDeleted_createdAt_idx`
  ON `Post`(`authorId`, `visibility`, `isDeleted`, `createdAt`);
