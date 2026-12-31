module.exports = {
  apps: [
    {
      name: "easonfansclub",
      cwd: "/home/apps/easonfansclub/current",
      script: "npm",
      args: "run start",
      env: {
        NODE_ENV: "production",
        // Offer explicit owner enrollment; legacy owners remain on the singleton.
        POST_DRAFT_LIFECYCLE_V2: "1",
        // Explicit owner-only recovery for newly rejected posts; no purge worker or historical notifications.
        POST_REJECTION_RETENTION_ENABLED: "true",
        // Resume candidate: enable aggregation only by explicit protected 100→110 dispatch; archive stays off.
        POST_REVIEW_AGGREGATE_RECORD_EVENTS: "true",
        POST_REVIEW_AGGREGATE_ENABLED: "true",
        POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED: "false",
        // Best-effort observations of new normalized content image families only. No delete authority.
        MEDIA_OBJECT_INVENTORY_V1: "1",
        WEB_POST_VIDEO_WAKE_FILE: "/home/apps/easonfansclub/shared/web-post-video.wake",
        PORT: "3000",
        // V4.2 顺大师道具功能开关。持久化到 PM2 启动配置，确保 pm2 reload、
        // resurrect 及服务器重启后仍为 true；仅靠 .env 或临时注入会在标准
        // reload(--update-env) 时丢失，正是 2026-11-28 生产故障的成因之一。
        SHUN_ITEMS_ENABLED: "true",
        PROFILE_POST_COLLECTION_WRITE_POLICY: "reader-v1",
        FRAME_CREATOR_WEEKLY_SALARY_V2: "1",
        DAILY_PRESCRIPTION_SPECIAL_V2: "1",
        DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES: "1",
        ANGEL_GIFT_CD_MUSIC_ENABLED: "1",
        // Ordered capture and public read after verified additive schema and complete source reconciliation.
        ANGEL_GIFT_RANKING_CAPTURE_ENABLED: "1",
        ANGEL_GIFT_RANKING_WORKER_ENABLED: "0",
        ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED: "0",
        ANGEL_GIFT_RANKING_READ_ENABLED: "1",
        ANGEL_GIFT_RANKING_BACKFILL_ENABLED: "0",
        ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED: "0",
        ANGEL_GIFT_RANKING_REPAIR_ENABLED: "0",
        // Paired voice release; audited administrator configuration remains the feature gate.
        VOICE_COMMENT_RUNTIME_ENABLED: "1",
        VOICE_COMMENT_WORKER_ENABLED: "0",
        VOICE_COMMENT_RELEASE_READY: "1",
        VOICE_COMMENT_TRANSCRIPTION_READY: "0",
        // Stage A schema and Stage B Web/PWA have been verified dark. Protected skip-db activation only.
        MATERIAL_REDEMPTION_POPUP_ENABLED: "1",
        TOPIC_SUGGESTION_ENABLED: "1",
        // Enable administrator PNG overlay uploads after isolated route and actual COS QA.
        AVATAR_FRAME_EFFECT_PNG_UPLOAD: "1",
        // Keep existing browser groups supported even if enrollment is paused.
        WEB_AUTH_READ_POOL_V1: "1",
        WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1: "1",
        WEB_MULTI_ACCOUNT_V1: "1",
        // Enable bounded server-proven buffer recovery for the existing prepared single-GET playback.
        GUESS_SONG_PREPARED_PLAYBACK: "1",
        GUESS_SONG_BUFFER_RECOVERY: "1",
        GUESS_SONG_SINGLE_GET_AUDIO: "1"
      }
    },
    {
      name: "instagram-sync-worker",
      cwd: "/home/apps/easonfansclub/current",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "scripts/instagram-sync-worker.ts",
      autorestart: true,
      max_restarts: 5,
      min_uptime: "30s",
      restart_delay: 60000,
      // The worker can be in a provider call for up to five minutes. Allow it
      // to finish the leased run after SIGTERM before PM2 force-kills it.
      kill_timeout: 6 * 60 * 1000,
      env: {
        NODE_ENV: "production",
        WEB_AUTH_READ_POOL_V1: "0",
        ANGEL_GIFT_RANKING_CAPTURE_ENABLED: "1",
        ANGEL_GIFT_RANKING_WORKER_ENABLED: "1",
        ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED: "1",
        ANGEL_GIFT_RANKING_READ_ENABLED: "0",
        ANGEL_GIFT_RANKING_BACKFILL_ENABLED: "0",
        ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED: "0",
        ANGEL_GIFT_RANKING_REPAIR_ENABLED: "0",
        // Paired voice release; audited administrator configuration remains the feature gate.
        VOICE_COMMENT_RUNTIME_ENABLED: "1",
        VOICE_COMMENT_WORKER_ENABLED: "1",
        VOICE_COMMENT_RELEASE_READY: "1",
        VOICE_COMMENT_TRANSCRIPTION_READY: "0",
        POST_DRAFT_LIFECYCLE_V2: "0",
        POST_REJECTION_RETENTION_ENABLED: "false",
        // Video-ready transitions also write the durable queue event.
        POST_REVIEW_AGGREGATE_RECORD_EVENTS: "true",
        POST_REVIEW_AGGREGATE_ENABLED: "true",
        POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED: "false",
        MEDIA_OBJECT_INVENTORY_V1: "0",
        MATERIAL_REDEMPTION_POPUP_ENABLED: "0",
        TOPIC_SUGGESTION_ENABLED: "0",
        WEB_POST_VIDEO_WAKE_FILE: "/home/apps/easonfansclub/shared/web-post-video.wake"
      }
    }
  ]
};
