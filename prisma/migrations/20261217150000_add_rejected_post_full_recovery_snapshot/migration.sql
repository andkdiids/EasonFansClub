-- Additive only; legacy overrides without a complete snapshot cannot be restored.
ALTER TABLE `PostRejectedRecoveryDraft` ADD COLUMN `snapshot` JSON NULL;
