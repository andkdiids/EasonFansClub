# Optional Nginx packet admission candidate

These example files are not loaded by the production release or Nginx workflows. Adding the shared zone alone changes no routing. In a future approved canary, include the zone once in the `http` context and the opt-in route in each eligible TLS virtual host. Configure the existing trusted real-IP boundary and run `nginx -t` before reload. The fixed bucket is shared across those virtual hosts. Removing the route include restores original routing for new requests; do not automatically replay or reroute any already-admitted request. Drain the old process before terminating it.

The exact route has 10 active requests per Nginx instance, bounded request buffering and independent upstream timeouts. Connections whose headers are incomplete are not counted by `limit_conn`; preserve the server-wide header timeout and size limits. This is not a cross-origin or cross-instance quota, and does not replace the existing packet rate controls. Forward the canonical trusted IP and scrub internal middleware headers. Preserve user-facing origin and authorization headers. An edge admission 503 means the request was not forwarded; upstream JSON errors retain their body. Nginx-generated gateway failures after attempted forwarding use a conservative unknown-result code, never replay or fail over; resolve with the original claim identity. Do not treat a proxy timeout as rollback.

References: [Nginx connection limiting](https://nginx.org/en/docs/http/ngx_http_limit_conn_module.html), [Nginx HTTP proxy module](https://nginx.org/en/docs/http/ngx_http_proxy_module.html), [official Nginx downloads](https://nginx.org/en/download.html). The development test uses the official Docker image at `nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce` (1.30.9-alpine).

## Isolated edge fixture

Run `tests/fixtures/packet-edge-nginx-upstreams.mjs` inside a disposable Node container, publishing only loopback host ports for guest 8080 and 8081. Start the pinned Nginx container sharing that fixture container's network namespace. Mount `deploy/nginx` read-only at `/qa` and `tests/fixtures/packet-edge-nginx-qa.conf` at `/qa-test/nginx.conf`; use the nginx entrypoint with `-t -c /qa-test/nginx.conf` first, then with `-c /qa-test/nginx.conf -g 'daemon off;'`. Set `PACKET_EDGE_NGINX_QA_PORT` and `PACKET_EDGE_NGINX_QA_DISABLED_PORT` to the two chosen host loopback ports and run `node --test tests/packet-edge-nginx.smoke.mjs`. Stop only these dedicated fixtures when done.

These tests exercise real Linux Nginx with simulated main/packet upstreams. They are not real Next/MySQL, browser or production evidence. Next gate: use the same Nginx with both real apps in independently capped Linux processes, fixed-total pool budget (for example web 12 versus web 8 plus packet 4), disposable shared MySQL, independent traffic drivers and balanced read-only main probes. Validate transport, per-route p95/p99, wallet and replay, and measured host/DB attribution before activating any route.

## Hosted full-app experiment (manual and default off)

The separate `.github/workflows/packet-linux-mixed-qa.yml` is off by default.
The least-invasive launch is an explicitly approved same-repo draft PR from
a `qa/packet-linux-*` branch, then apply the `qa:packet-linux-mixed` label
to start the representative profile on the exact PR head. No production merge
is required. Forks, ordinary PRs and pushes cannot start it. Where a manual
dispatch is available, `load_profile=representative` (default) or `extended`
can be selected. The workflow never participates in release or changes active routes. It takes no
production secrets. The disposable service binds MySQL only on localhost, and
the runner refuses other database names, credentials or network origins.

Run through actual pinned Linux Nginx at 8081 with the app pool capped at 12,
then restart only the test main app with the pool capped at 8 and route 8080 via
an independent packet Next process with the remaining 4. Schema setup and
ledger validation use separately scoped fixture connections outside the burst.
A second driver process issues real authenticated notification unread requests
and public forum feed GETs against the corresponding main path. The fixture does
not forge any public client addresses; only this runner's loopback Nginx trusts
its synthetic source header, so rate-limit buckets remain independent. Use an
additional shared-NAT experiment separately if needed.

Both candidates run repeated 50/100 bursts. Extended adds 300/500/1200/2000 to
the split candidate only; don't compare those tiers as matched shared-pool A/B.
No automatic retries. A transport loss or missing wallet entry fails the gate,
even when there are controlled busy responses. No-equivalence caveat: if the
split edge rejects requests before queueing them, identical offered load does
not mean identical admitted work. Compare both. Main P95 is compared to
per-route matched overlap samples; the split run fails on any increase beyond
20%. The hosted job has a finite 35-minute limit and fixed per-request deadlines.

This verifies real Next route and middleware execution, not a running production
PM2 worker stack. Forum requires the actual seeded synthetic post, not a realistic large
board/population. Same-runner CPU competition and network topology
remain, and main/packet do not yet have independently assigned physical cores.
Capacity decisions require repeated runs with realistic fixture sizes, process
CPU/RSS/loop delay and MySQL wait metrics, and a production-sized isolated
topology. If timing, ledger, or error gates fail, leave routing disabled; there
is no automatic activation or production rollback step in this workflow.

Before each hosted arm, loopback readiness proves the Nginx listener is alive,
then unauthenticated direct and proxied notifications must return 401. The same
seeded user must receive an integer unread count both directly and via Nginx.
Diagnostics preserve real HTTP status and distinguish connection errors,
redirects, non-JSON, malformed JSON and failed body reads without logging
credentials or response bodies. Forum uses the normal signed browser cookie
because the production middleware does not allow bearer-only forum feed GETs.
The local hosted-config smoke substitutes a guard-preserving synthetic
upstream; it cannot establish real Next/MySQL authentication.

The first hosted run (job 153687735477) built the Linux application and passed
Nginx syntax, then failed notification preflight before the first burst. Its
original harness collapsed several HTTP/transport faults into status zero;
the exact root cause is not established. No hosted rerun is implied here.

## Paired 100-client measurement

The opt-in hosted workflow defaults to paired100. This profile skips the
previously exercised 50-client tiers and uses twelve fresh 100-claim packets
per topology. Run shared and split on one runner using the same total pool
budget. The independent probe driver schedules a fixed 2.4-second launch
window with forum and notifications alternating every 20 ms. Compare only
probes dispatched while the claim burst was in flight, pairing control probes
by route and scheduled slot. Alternate idle-before/idle-after by wave to
reduce ordering bias. This is deliberately a front-of-burst window, not full
drain latency; claim timings still cover the whole burst. Require at least 100
pairs across at least eight waves per route, or mark the split gate
inconclusive. The matched idle +20% P95 gate and seeded auth / ledger
assertions remain in force. These are pilot empirical point estimates, not
confidence bounds or a production capacity limit.

This is an equal-offered comparison. Read the submitted and committed counts
independently; 100 offers with 10 grants are not equivalent to 100 grants.
A separate equal-success efficiency experiment is still needed and must
have equal committed workload as well as comparable rate and scope. The Nginx
fixture prints edge limit-generated 503 and upstream 503 separately, using the
limit status and upstream status (not guessing from identical response JSON).
It includes only synthetic wave calls, not replay attempts; other responses
are not assigned to a failure origin. CPU, measured pool occupancy, row-lock
timings, and broader mixed workloads are not in this pilot.

## Matched useful-work pilot (choose matched10 explicitly)

Run the separate hosted profile with 12 waves, each of 10 fresh claims spaced
40 ms apart on the same schedule in both topologies. A wave is only valid if
all ten independently committed claims reconcile against balances, ledger rows
and inventory, so both arms must settle exactly 120 with zero claim errors.
Replays are checked but excluded from offered and committed metrics. The
profile reports claim round-trip P50/P95/P99, outcomes, client dispatch lag,
and summed wave wall time. An over-20 ms dispatcher P95 makes the fixed-rate
comparison inconclusive. Independent core probes reuse the paired100 overlap
gate and report both routes. This is comparable completed work under the same
offered schedule, not a 100-user burst test or a claim of equal measured
throughput. The separate paired100 overload profile remains the default.

Topologies are serialized: both use the same web port, with a different
connection budget, and concurrent runs would invalidate resource isolation.
Each wave alternates whether its route control samples run before or after
the burst. For a release comparison, repeat the experiment with reversed
topology order on matched hardware before treating small effects as causal.
Process CPU/RSS and MySQL wait observations are still not collected by this
profile; do not infer them from latency.

### Optional Linux resource sampling

Enable resource_sampling when manually dispatching isolated QA. The sampler
reads only the two shell-started service processes after readiness, validates
their executable as Node and checks PID start time throughout. For shared mode
there is no dedicated packet process. Reports show cumulative CPU delta across
all threads of each direct Node PID, sampled point-in-time RSS, maximum
sampled RSS during the arm, and process-lifetime high-water marks at both ends.
They exclude child PIDs; observed children are explicitly flagged. A 1 second
cadence can miss short memory spikes. The measured window includes test
fixture setup/teardown, independent core probes and ledger reconciliation,
not application startup or exclusively requests. Failed/missing counters are
unsupported, not reported as zero. MySQL process CPU and per-client pool occupancy are not measured by the Node sampler.
Default runs do not start the sampler; no latency or correctness gates change.

### Optional matched10 diagnostic repeat

Explicitly dispatch this QA draft with load_profile=matched10,
arm_order=split-first, and optionally resource_sampling=true and
mysql_sampling=true. Do not use the ordinary QA label for this diagnostic:
that uses the original fallback profile/order and no optional collectors.
This is a second diagnostic repeat after the shared-first matched
comparison, not a new baseline, threshold calibration, or release gate
waiver. The arm order changes only process/routing startup order; use the
same paired schedule, synthetic participants, and accounting gates.

MySQL sampling uses two observer connections per arm to the exact
acknowledged loopback disposable fixture, never production. Global deltas
are per isolated database service, not attributed to an endpoint or PID.
They include observer connections and fixture setup/reconciliation/cleanup;
no sampling query runs during timed probes. Threads connected/running and
current lock waits are endpoint gauges, not peak pool occupancy. Completed
InnoDB row-lock wait count and wait milliseconds are separate cumulative
deltas. Missing, malformed, decreasing counters or detected server reset
yield null, not a claim of zero contention. No SQL text, DSN, or account
identifiers are emitted.
