-- Additive only. Existing DirectMessage rows intentionally keep a NULL sequence.
ALTER TABLE `Conversation` ADD COLUMN `lastMessageSequence` BIGINT NOT NULL DEFAULT 0;
ALTER TABLE `ConversationParticipant`
  ADD COLUMN `lastReadSequence` BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN `clearedSequence` BIGINT NOT NULL DEFAULT 0;
ALTER TABLE `DirectMessage`
  ADD COLUMN `sequence` BIGINT NULL,
  ADD UNIQUE INDEX `DirectMessage_conversationId_sequence_key`(`conversationId`, `sequence`);
