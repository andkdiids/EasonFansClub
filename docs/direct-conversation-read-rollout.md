# Direct conversation read sequence rollout

The FriendDock conversation menu can acknowledge only the latest message visible on that row at the time it is clicked. Do not replace that anchor with a server-side “latest at request execution” lookup. The server validates both the authenticated participant and the anchor in the requested conversation before advancing that participant’s cutoff. A later commit at the same timestamp remains unread. The normal read-on-open action continues to send the same legacy `{ messageId }` request body.

## Release ordering

1. Check the current schema and run the isolated MySQL fixture and drift gates. Apply the additive migration via the standard backed-up migration release path. It adds only three counters/markers, an optional sequence and its unique per-conversation index. It does not backfill, reorder, or rewrite existing messages. Evaluate index build duration/metadata lock on a production-size nonproduction copy as required by the release runbook.
2. Deploy the compatible code to every Web/API process and Worker before enabling the menu. Legacy NULL sequences continue using the pre-existing timestamps. The new writers always allocate the optional sequence in the same commit and under the same conversation row lock.
3. Enable `DIRECT_CONVERSATION_READ_MENU_ENABLED=1` only after the full fleet runs these readers and writers and real browser/database smoke gates are green. Older clients keep their old shapes: the message read endpoint accepts `{messageId}`, returns `readAt` as before with optional data, and the default GET pagination accepts/returns the old timestamp cursor. New Web explicitly opts into commit-ordered pagination. Message contents and canonical timestamps are unchanged.

## Rollback

Turn off or unset `DIRECT_CONVERSATION_READ_MENU_ENABLED` and restart the fleet for immediate UI reversion. Keep the sequence-compatible readers/writers and additive schema deployed. Do not rollback to timestamp-only application binaries after sequenced writes start: those binaries cannot represent the boundary between two equal-timestamp commits, and can report an incorrect unread state. Do not drop, reset or renumber the columns or perform a blanket mark-as-read during rollback. For core regressions, use a sequence-compatible forward patch or the verified compatibility build with the menu disabled.

Client scope and the aggregate counts remain restricted to the authenticated conversation participant. Clearing history still changes only that participant’s visibility; it does not delete shared messages, notify the peer, or clear another conversation.
