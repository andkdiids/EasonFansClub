# Post review notification aggregation V2: staged release and data governance

This is an additive, opt-in backend change. No existing moderation permission, Post status transition, review result, reward or original notification is changed by the migration itself.

## Gates and release order

1. Default: all three environment flags absent or false. Existing writers and readers remain legacy-compatible and do not query the new event table. The new table is additive and has no references to Post. No production schema command is run by application startup.
2. Apply the reviewed MySQL migration only through the repository's approved manual schema procedure. Confirm actual DDL equivalence, the new indexes and compatible code on every Web, API, and video processing process. Keep both enabled/archive flags false.
3. Set POST_REVIEW_AGGREGATE_RECORD_EVENTS=true everywhere and confirm actual transaction queue changes appear and do not alter the legacy display. Every real membership change writes one durable ENTRY/EXIT in the same transaction; replays are no-ops. Existing publication effects are independent.
4. After all writers use the new release, set POST_REVIEW_AGGREGATE_ENABLED=true on Web processes. The worker drains bounded historical event batches before the first activation. It then builds one recipient/key row per current authorized reviewer from the exact pending queue, preserves already-acknowledged legacy real pending items, and commits the activation marker in the same transaction. Until that marker is present, legacy notification display and fan-out remain enabled. At activation, check exact review queue count, active aggregate count, per-account unread counts, and authorization. App requests without order=time keep legacy order; the Web UI can opt in on both initial SSR and GET.
5. Observe worker errors, active/revoked role response, true pending count and notification summary separately. The worker polls only its indexed pending event queue each 5s while active and performs full projection reconciliation of the **indexed pending-review subset** and the bounded eligible-reviewer set no more than every 30s when idle. A process-local socket invalidation also observes committed cross-process control revisions. The database transaction serializes event processing and notification upserts; failure does not mark events processed.
6. Historical archive is a separate opt-in (POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED=true). Never use a global UPDATE or DELETE for history. Select an audited recipient scope privately; the script below advances at most 100 legacy records per transaction using (recipientId,key), preserving old readAt/content/ID/link. Every archive row gets the fixed control activation timestamp. The archive checkpoint is durable, and only matching ADMIN/REVIEW post-review keys with recognizable management links can be touched. Unrelated reviews and personal approval/rejection records do not match. While enabled, all precisely recognized old rows are logically absent from effective notification lists/summary even before archive completion.

## Owner-coordinated archive batch

Use the existing secured release shell/database configuration, never a public terminal transcript. Pass one already-audited recipient scope via POST_REVIEW_ARCHIVE_RECIPIENT_ID; do not print it. Set POST_REVIEW_ARCHIVE_BATCHES to 1-10 and invoke:

    pnpm exec tsx scripts/post-review-aggregate-archive.ts archive

Repeat by scope only after checking counts, transaction latency, and errors. The script outputs aggregate counts only, no notification content or identities. It stops on error and never treats omitted/invalid inputs as an all-recipient operation. The completed flag means the current scoped keyset is exhausted; another deliberate pass can catch a delayed legacy writer.

## Rollback

Disable POST_REVIEW_AGGREGATE_ENABLED and POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED on all Web processes. Keep recording only if the additive schema remains intact. The legacy list/summary ignores the stable aggregate, and the historical original rows still exist. To reverse physical archive metadata, use the same private recipient scope and bounded command:

    pnpm exec tsx scripts/post-review-aggregate-archive.ts rollback

Only the exact stored activation timestamp and exact legacy match are eligible; no original readAt or content is changed. To reactivate after a rollback, require a fresh coordinated bootstrap review; never blindly enable an old control marker with unvalidated state. Preserve the additive event table, stop enabled workers before any schema remediation, and do not DROP data as a rollback step.

## Acceptance / limitations

The dedicated post-review-aggregate-mysql workflow creates and uses only loopback MySQL ecfc_post_review_qa. The application defaults never trigger production DDL or archival; actual deployment and historical remediation must be approved and executed by the release coordinator. Native UI parity is a separate task; server security is not conditional on Native UI updates.
