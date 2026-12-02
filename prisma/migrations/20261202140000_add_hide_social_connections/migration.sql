-- PROFILE_SOCIAL_VISIBILITY_PRIVACY_V1: hide following/follower counts and lists.
-- Default false preserves the historical public behaviour for every existing
-- and newly created privacy row; no backfill is needed.

ALTER TABLE `UserPrivacySetting`
  ADD COLUMN `hideSocialConnections` BOOLEAN NOT NULL DEFAULT false;
