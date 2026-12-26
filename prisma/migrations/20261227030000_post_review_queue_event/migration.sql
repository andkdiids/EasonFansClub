CREATE TABLE `PostReviewQueueEvent` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `eventKey` VARCHAR(64) NOT NULL,
    `postId` VARCHAR(191) NULL,
    `kind` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,
    `checkpoint` VARCHAR(191) NULL,
    `state` JSON NULL,

    UNIQUE INDEX `PostReviewQueueEvent_eventKey_key`(`eventKey`),
    INDEX `PostReviewQueueEvent_pending_idx`(`processedAt`, `id`),
    INDEX `PostReviewQueueEvent_post_idx`(`postId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
