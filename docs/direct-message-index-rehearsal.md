# Disposable direct-message index rehearsal

This is a test-only scaffold for the three checked-in statements in `20261209090000_add_direct_conversation_read_sequence`. It does **not** run in ordinary tests, change the feature, approve a deployment, read a production database or establish production equivalence.

## Allowed venue and invocation

Use the disposable MySQL 8 GitHub service in the existing **Direct conversation read on isolated MySQL** workflow, only on a ref with this optional job code and with explicit operator authorization. Choose manual input `synthetic_index_rows=100000` if the workflow exists on the GitHub default branch. An unmerged workflow is exercised instead by one non-production draft PR in this repository: exactly `test/direct-message-index-rehearsal` → `fix/global-unread-consistency-dm` opts into the 100k job. Do not merge that draft or target it to `main` to obtain a run. The job installs the legacy Prisma schema with the four new columns and unique index omitted; the rehearsal requires that **User, Conversation, ConversationParticipant and DirectMessage are all empty**. It refuses to clear, reuse or restore a nonempty database. The browser and normal fixture run as usual for default `off`; they are not part of a synthetic-scale manual run. This document is not permission to create or trigger a new remote run.

The script never falls back to `DATABASE_URL`, `.env`, a remote host, a tunnel, or prod credentials. It only accepts the existing, exact loopback fixture identity. An explicitly authorized local run additionally pins the twelve-character hostname of the independently verified, disposable Docker container through `DIRECT_INDEX_REHEARSAL_LOCAL_CONTAINER`. Refuse reuse of any data volume. This check is in addition to inspecting the old empty schema. Outside a verified disposable environment, run only the guard test with no opt-in variables.

`1000000` is a second, optional rung, not an automatic follow-up. It needs a fresh service, new authorization, the manual opt-in, at least 5 GiB host memory and 6 GiB reported scratch space. Host scratch checks are coarse and do not measure a separately configured Docker volume; if capacity or wall-clock budget is uncertain, stop at 100k. Never run both rungs in the same database. Jobs and test suite have explicit wall-clock limits.

## What is measured

- Exact synthetic rows, sparse/hot thread shape, old-table on-disk byte estimates, engine version and seed/setup duration.
- A separate bounded probe: another session keeps a short transaction open after reading DirectMessage. The exact index ALTER must return MySQL 1205 with a one-second metadata lock timeout, the holder is released, and no destructive operation is used to clean it.
- Apply only the three exact, audited statements in their checked-in order. Record the client elapsed time for each. Sample a normal latest-message read and a compatible timestamp-only write in separate bounded sessions before and during the apply, with successful p50/p95/p99/max timings and errors/timeout counts. “Overlap” means overlapping observed query/ALTER client time; it does not itself prove every sample waited on metadata locks.
- Verify the existing synthetic messages remain NULL-sequenced, the other additive markers default to zero, and the exact unique composite index has the right column order. The JSON line begins `"kind":"synthetic-direct-index-rehearsal"` and contains no original records, credentials or private text.

These figures are an isolated rehearsal. Do not claim the production-size release preflight passed solely from a sample or extrapolation. Still verify authorized pooled production-equivalent shape/bytes, engine/storage/I/O fit, replica or service-specific constraints, and a protected rollout/rollback plan before the sequence migration or manual per-chat read menu is enabled. Until then the UI remains off and independently deployed no-DDL unread fixes stay unaffected.
