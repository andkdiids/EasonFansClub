# 執藥風雲榜及歷史執藥檔案 V1 — implementation checkpoint

Scope: user request ECFC_ANGEL_GIFT_RANKING_AND_STATISTICS_V1, 2026-12-28 Beijing. This is a new read/statistics subsystem. No changes to draw probability, fees, grants, serial allocation, album material, animation, audio or original ownership.

## Read-only production audit (2026-12-28 00:51–00:53 Beijing)

Production Web e412589122011642d0e6e218a56b1418c5ad8989, six campaign rows; four with draws. 149,372 committed PharmacyDraw rows / 3,093 distinct users. All paid draws reconcile to one PHARMACY_DRAW_COST ledger row and the exact amount; zero free rows at this snapshot. No asset or data modification. Count is a point-in-time observation, not a backfill result.

| Period | Committed rows | Participants | Single / five / ten operations | Prize target evidence |
| --- | ---: | ---: | --- | --- |
| 病态三部曲 (participating period) | 14,867 | 1,861 | 14,132 / 115 / 16 | 3 current/observed, four post-start prize audits missing original target values; not proven |
| 澳尾·810 | 68,393 | 2,627 | 42,553 / 3,064 / 1,052 | 10 current/observed; no post-first-draw prize mutation found, further prove start snapshot |
| 恋爱三部曲 | 26,189 | 1,798 | 18,244 / 1,165 / 212 | 3 current/observed, two post-start prize audits missing original target values; not proven |
| Recording Sessions I | 39,923 | 1,593 | 19,378 / 1,895 / 1,107 | 10 current/observed; one post-first-draw probability batch, zero enabled-state changes; further prove start snapshot |

102,933 timestamp operation groups; zero non-contiguous base-key/suffix shapes, size mismatches, within-batch balance-chain mismatches. Existing server writes base key then :1..:9 with a common drawAt and random UUID ids. This proves inside-batch order only. Client request time is captured before taking the user/campaign lock, so cross-operation chronological order cannot be asserted solely from timestamps when requests overlap. A complete historical rank requires verifiable original target membership and true order; never fabricate one from the current prize list or random UUID sort. Unknown history still preserves actual committed totals and confirmed operation sizes.

## Implementation boundaries

- Explicit persisted ordinal per committed result for future draws, allocated under existing user/campaign transaction locks. Idempotency branch must return existing results before any allocation. Use additive nullable fields for old rows or a durable per-batch event, never a frontend event. Target snapshot captured at formal start under campaign lock, immutable while running; after-start target edits require impact and confirmation, not silent recomputation. For a legacy campaign without adequate evidence keep HISTORICAL_INCOMPLETE, separate actual count from rank eligibility.
- Projection records bounded, indexed by campaign/user and scores, updates under unique keys and per-user monotonic sequence. No full history scan on page or rank query, no changes to settlement/grants. Distinct targets from actual drawn badgeId even if already owned; the collection-reward badge (non-draw gift) is excluded unless an actual target. Hidden denominator and any hidden fields must not leak. 
- Backfill with bounded keyset, durable checkpoint, exact batch verification, ledger counts, defer ranks when uncertainty; use isolated DB test, reconcile and reversible statistics-only rebuild. Store point rules/version at start and immutable settlement rows with unique campaign/board/user constraints. Exact effective status uses actual time, not stale raw ACTIVE/SCHEDULED labels. Finalization coordinates draw lock and durable projection watermark; no new charge/grant.
- Web/PWA: independent compact rank/record panels and admin statistics, account-bound private no-store, public fields limited; cached indexed board and individual rank. Native later adapts contracts. No changes to CD components other than the two small entry points.
- Pure reducer and rank/points reference tests are only an initial verified component. No database schema, projection path, backfill, API, UI, migration, formal build, or deployment has passed yet.


## Initial durable order capture checkpoint (01:03 Beijing)

Added a nullable per-result rankingOrdinal and unique (userId,campaignId,rankingOrdinal), and a durable ordered batch event with unique start ordinal. Capture is dark unless ANGEL_GIFT_RANKING_CAPTURE_ENABLED=1; original locks, probability, fee, grant, inventory and idempotency semantics remain. Under the existing lock, count actual prior committed rows (reuse original count when configured), persist ordinals in order and insert one event only after all original rewards and ledger writes succeed. A capture-off interval preserves actual count and leaves a visible ordinal gap; a replay or rollback creates no event. Added explicit isolated real HTTP assertions for these scenarios, including distinct concurrent requests and limit exhaustion. Schema validation, client generation, migration schema-diff comparison, pure 5 tests and affected-file lint passed before this last test extension. Real HTTP and full CI are pending; snapshot/projection/backfill/finalization/UI and deployment remain unimplemented/not verified.

## 01:25 checkpoint
First capture-only PR #659 at 8ff13848 passed the genuine isolated HTTP fund-safety workflow, and 20/22 total workflows. Remaining two failed because the exact whole-schema guard and isolated migration list lacked the new additive migration, not because of a draw failure. Added the exact reviewed schema entries and both explicit migration paths without relaxing historical immutability or drift checks. New period snapshot and user/period projection tables, strict state decoding, ordered transactional event consumption, duplicate replay and gap waiting now implemented. New period capture is only on the existing transaction/feature flag and does not infer legacy snapshots from a mutable current pool. Local 12/12 guard+core tests, Prisma validation/generation, affected ESLint and targeted TypeScript pass. Whole local TypeScript default heap hit OOM (not a source diagnostic); CI must verify full types. New HTTP projection assertions still await CI. Formal-start/admin protection, historical recovery, worker scheduling, settlement, APIs, UI and deployment remain pending.
