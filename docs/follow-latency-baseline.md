# Follow latency baseline (Phase 1)

This baseline compares **synthetic one-way follows** against a disposable MySQL 8 service. It does not establish a production cause, measure HTTP/auth/CDN, validate a 500-user target, or prescribe a change to transaction locking.

## Compare on the isolated CI fixture

The existing recording-sessions integration workflow creates a new empty `ecfc_follow_perf_qa` schema in its disposable MySQL service and uses a DML-only user of the same name, restricted to that schema. The benchmark rejects production mode, non-loopback DSNs, root and general application accounts, and nonempty fixture user tables. Never point it at production, a production tunnel or a shared DB. Set `FOLLOW_PERF_QA=1` and supply `FOLLOW_PERF_DATABASE_URL` for that disposable fixture as in the workflow. Only the optional explicit `FOLLOW_PERF_LARGE_QA=1` runs the 25/50/100 ramp; it is never enabled in CI. Use a manually prepared disposable MySQL 8 instance as required by the guard. Repeat an isolated comparison to assess noise; do not require a particular speed ratio as a functional assertion.

For each small level, run three order-alternating fresh cohorts against one recipient and dispersed recipients with an eight-connection pool, reporting status, service p50/p95/p99, phase histograms, and retries. Do not time account seeding. Assert canonical edges, legacy projection edges and notifications all equal the successful request count. A failed wave or deadline stops future ramps; the CI step is time-bounded and discards the database.

## Stage phase timings without collecting identities

`FOLLOW_OBSERVABILITY=1` enables a once-per-minute bounded histogram per process. It is **off by default**. This change does not enable it on any host. Before enabling anywhere beyond an isolated fixture, confirm the approved metrics destination, retention and budget. Export only `[follow.metrics]` events, not the neighboring existing notification logs that include user identifiers. New events receive fixed histogram buckets and outcome/retry classes only: no actor, recipient, raw SQL/error messages, full paths or request bodies. The scopes are one service call, authorization-independent service preflight, transaction callback admission time, pair lock-query elapsed, and total transaction attempts (relation and notice separately). Admission includes scheduling/connection acquisition; lock-query elapsed includes round trips and isn't a database lock-wait measurement. Known conflict retries are counted separately. Record merged throughput and histogram percentile estimates across processes rather than averaging shard percentiles.

## Historical report if approved aggregate access becomes available

Compare Beijing **2026-12-09 13:10–13:40** (UTC 05:10–05:40) with **13:40–14:48+** (UTC 05:40–06:48+). Collect fixed five-minute UTC route-category counts, status classes, and p50/p95/p99 upstream and end-to-end from approved structured Nginx metrics if present. Categories are follow-write, profile-read, connection-list-read, and other; classify by HTTP method and normalized route, not by raw path, query, request ID, header, or identity. Return aggregates only.

Align those bins with approved aggregate CynosDB/MySQL (Threads_running, pool/connection saturation, row lock and deadlock deltas), process restarts/loop delay, and deploy window markers. Check what was already retained for the incident; enabling metrics later cannot reconstruct past timings. Separate an increase in profile reads from follow writes, and correlation from causation. No production replay, stress traffic, secrets, raw log transfer, or infrastructure purchase is part of this baseline.

## Phase 2 candidate: combine reads beneath the same locks

The application remains on the original predicates unless FOLLOW_COMBINED_PAIR_READS=1 is explicitly set. Do not enable it in production as part of this comparison. Both transactions still acquire both users in the same order. The candidate makes one parameterized eligibility/block query and one parameterized relationship/cooldown query, reducing two point reads to one in each applicable critical section. No write, freshness predicates, indexes, retry policy, or public endpoint behavior are intended to change.

Set FOLLOW_PERF_COMPARE_QA=1 only in the disposable fixture to run the original and candidate variants in alternating fresh 10-concurrency cohorts under the same MySQL process and pool. The optional larger compare (25, not 50/100) still requires the explicit larger-test flag. Analyze service p95 alongside exact guard-query time and total transaction attempts; sample size and query plan are limited to the isolated fixture. Do not promote on differing service p95 alone. A candidate regression or scan risk keeps the flag off.

## Bounded HTTP follow comparison

The existing disposable MySQL workflow also starts a real Next server on loopback for each variant, with a clean fixture-only environment and an outbound loopback guard. It uses fresh synthetic users, signed sessions, normal same-origin handling, and the actual Web follow POST plus followers-list GET control. It checks unauthenticated/cross-site requests before running the 1/5/10 ramp; 25 and 50 require the explicit isolated ramp flag. Hot and dispersed writes alternate around an independent read-only control. Each step stops on any mismatch/error/429, the 1-second write or 500-millisecond read p95 threshold, database activity not returning to baseline, or the time cap. There is no replay or sustained production traffic. HTTP timing includes real Next dev/middleware/session and request overhead in disposable CI, not production capacity.
