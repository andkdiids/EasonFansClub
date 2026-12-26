# Post review notification aggregation V2: staged release and data governance

This is an additive, opt-in backend change. No existing moderation permission, Post status transition, review result, reward or original notification is changed by the migration itself.

## Gates and release order

1. Default: all three environment flags absent or false. Existing writers and readers remain legacy-compatible and do not query the new event table. The new table is additive and has no references to Post. No production schema command is run by application startup.
2. Apply the reviewed MySQL migration only through the repository's approved manual schema procedure. Confirm actual DDL equivalence, the new indexes and compatible code on every Web, API, and video processing process. Keep both enabled/archive flags false.
3. Set POST_REVIEW_AGGREGATE_RECORD_EVENTS=true on both reviewed easonfansclub Web and instagram-sync-worker (the video submission worker) releases and confirm actual transaction queue changes appear and do not alter the legacy display. Every real membership change writes one durable ENTRY/EXIT in the same transaction; replays are no-ops. Existing publication effects are independent.
4. After all writers use the new release, set POST_REVIEW_AGGREGATE_ENABLED=true on the reviewed Web and Instagram/video-worker processes together. Only the Web server consumes the aggregate queue; the video worker also requires enabled=true to stop the old per-post notification fan-out. The worker drains bounded historical event batches before the first activation. It then builds one recipient/key row per current authorized reviewer from the exact pending queue, preserves already-acknowledged legacy real pending items, and commits the activation marker in the same transaction. Until that marker is present, legacy notification display and fan-out remain enabled. At activation, check exact review queue count, active aggregate count, per-account unread counts, and authorization. App requests without order=time keep legacy order; the Web UI can opt in on both initial SSR and GET.
5. Observe worker errors, active/revoked role response, true pending count and notification summary separately. The worker polls only its indexed pending event queue each 5s while active and performs full projection reconciliation of the **indexed pending-review subset** and the bounded eligible-reviewer set no more than every 30s when idle. A process-local socket invalidation also observes committed cross-process control revisions. The database transaction serializes event processing and notification upserts; failure does not mark events processed. The monotonic activation marker is memoized positively per process after proof, with single-flight one-second negative caching and no cached failures; transaction reads bypass this memo. postReviewUpdatedAt records the latest committed real queue projection change, not a user's read action. createdAt remains the ordering and acknowledgement version; pure exits do not reorder or re-open a read notification.
6. Historical archive is a separate opt-in (POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED=true). Never use a global UPDATE or DELETE for history. Select an audited recipient scope privately; the script below advances at most 100 legacy records per transaction using (recipientId,key), preserving old readAt/content/ID/link. Every archive row gets the fixed control activation timestamp. The archive checkpoint is durable, and only matching ADMIN/REVIEW post-review keys with recognizable management links can be touched. Unrelated reviews and personal approval/rejection records do not match. While enabled, all precisely recognized old rows are logically absent from effective notification lists/summary even before archive completion.

## Formal deployment / activation control

- The approved release entry is .github/workflows/deploy.yml (Deploy to Tencent Cloud). A mixed merged commit containing this schema and worker triggers default full; otherwise dispatch reviewed main explicitly with db_mode=full and the independently observed exact live SHA. Check the locked CAS preflight, drain, actual Prisma migrate deploy + status, Web/worker release SHA and migration ledger; never use skip-db to bypass the new table. In case of historical-ledger mismatch, use the existing read-only migration diagnostic and stop before any repair or resolve. No production prisma db push.
- The repository's existing first-prescription/salary activation uses reviewed ecosystem.config.js plus deploy-safety checks, explicit workflow_dispatch approval and expected live SHA. Apply the same protected mechanism in a separate release-control change before enabling these new flags: exact dark-compatible live artifact, exact DDL/ledger read-only validation, strict previous/candidate flag state, Web + video-worker process verification and failure rollback. Use reviewed release configuration, not a shell-injected env or ad-hoc pm2 restart. An explicit app-only rollout is permissible only after successful required full migration; prevent accidental first activation from an automatic push.
- Use the same protected release path to disable activation on both processes if required. Disable archive execution, retain the table, and wait until the new processes and exact flag values are verified before any replay or marker reset. Do not edit active marker underneath a still-enabled process (its monotonic positive cache deliberately assumes this release invariant). The separately approved archive operation can use a private audited recipient manifest, scoped short batches and aggregate-only output; do not place recipient IDs in public logs or workflow input.

## Protected first recording release (record-only)

After the dark full release is proven live, merge the reviewed record-only candidate. This release deliberately configures both easonfansclub and instagram-sync-worker with RECORD_EVENTS=true and ENABLED=false / ARCHIVE_ENABLED=false (the exact POST_REVIEW_AGGREGATE_* names in ecosystem.config.js). It neither activates the aggregate projector nor runs historical repair.

Use the official Deploy to Tencent Cloud workflow on ref main:

- db_mode=skip-db (only because the dark predecessor already ran the required full migration);
- expected_live_sha=the freshly observed, full 40-character compatible dark Web/Worker SHA;
- first_post_review_record_enable=true;
- all unrelated first-enable and recovery inputs remain false.

The first-transition guard rejects an automatic push/default full, missing approval, wrong or incompatible live SHA, disagreeing writer flags, early aggregate/archive activation, or schema/ledger mismatch before process stops/current switch. Use the existing infra-only merge marker to avoid an intentionally rejected automatic push and dispatch only after the locked live and candidate SHAs are known. The actual read-only proof checks the complete queue table shape (eight columns, four visible indexes), exact applied migration checksum/ledger and absence of an aggregate control row. No DDL or data repair runs in this phase.

Inspect the protected release output: POST_REVIEW_RECORD_ACTIVATION_SCHEMA/LEDGER=PASS, CONTROL=ABSENT; POST_REVIEW_PROCESS_FLAGS and POST_REVIEW_DUMP_FLAGS for both allowlisted services are 100; POST_REVIEW_BOTH_WRITERS_AND_DUMP=100 and exact live Web/Worker/Packet SHA. The flag tuple is record/aggregate/archive. Continue to observe real business transitions; a zero event count without new submissions is not itself a failure. Read only aggregate event-kind/processing counts, legacy notice counts and role-scoped real pending count; do not create fake production posts, replay events, print IDs or initiate historical backfill. Existing notification display remains legacy until a distinct separately approved activation.

If deployment fails before switch, the guard makes no live change. If the internal official deploy rollback restores the dark release, it explicitly replaces stale PM2 flags on both services, verifies each process, and saves/verifies both reboot snapshots as 000. The separate external fallback intentionally reloads only Web and therefore refuses to cross a shared post-review flag boundary. For a cross-boundary reversal, use a reviewed record-off release setting both writers to false via the same official paired CAS deployment, first_post_review_record_enable=false. Keep the additive table and all real events intact. No ad-hoc shell env, PM2 restart or destructive database rollback. Aggregation activation and archive execution are separate reviewed stages.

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
