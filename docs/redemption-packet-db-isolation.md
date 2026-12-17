# Packet database connection bulkhead (first stage)

`REDEMPTION_PACKET_DB_ISOLATION=1` opts the public packet API into its own lazy Prisma client: at most four connections per Web process, and two seconds maximum Prisma pool wait. Authentication, existing SQL rate-limit operations, packet queries and ledger transactions inherit the scoped client. The database URL, TLS options, database and financial transaction remain unchanged. Off by default; an enabled but invalid connection configuration fails only the packet API and does not fall back to the main pool.

Budget four additional DB connections for **each** Web replica. This is not CPU/process, shared MySQL lock, Redis or multi-replica admission isolation. The packet route has existing per-process admission caps; initial page rendering, middleware, the site layout, and admin endpoints are outside this context. Do not label this a full P0 deployment or a production capacity result. Run controlled mixed traffic with this mode off/on and verify outcome accounting and unrelated route latency before rollout. Disable the option to revert without schema changes.

### Local mixed HTTP benchmark

Use a fresh local MySQL 8 test instance and create only the disposable
`redemption_packet_load_qa` schema. After applying the current Prisma schema
to that database, launch a new test process per mode:

```sh
export PACKET_LOAD_QA_DATABASE_URL='mysql://USER:PASSWORD@127.0.0.1:PORT/redemption_packet_load_qa'
export PACKET_LOAD_QA_ACK=disposable-local-database
REDEMPTION_PACKET_DB_ISOLATION=0 pnpm exec tsx --test tests/redemption-packet-http-load.test.ts
REDEMPTION_PACKET_DB_ISOLATION=1 pnpm exec tsx --test tests/redemption-packet-http-load.test.ts
```

The default waves send 50 and 100 simultaneous authenticated claims with unique
synthetic accounts and source-IP keys. Set `PACKET_LOAD_QA_SIZES=300,500,1200,2000`
for larger **local** runs. Never point this test at a production tunnel, proxy,
or shared schema. The test uses a fresh schema and may leave rate-limit or
audit rows behind; discard the disposable schema after testing.

The loopback adapter invokes the real claim POST and notification unread-count
GET, with real Bearer session verification and Prisma queries. It does not
boot Next or test browser cookie auth, middleware, SSR, the reverse proxy,
production routing, or a second process. Both modes cap the main pool at four;
the isolated mode adds a separate four-connection packet pool. This is not a
fixed-total-connection A/B comparison.

Per wave, 60 notification probes at 100 ms intervals provide both the no-claim
baseline and a claim-overlap sample. Output includes response time p95/p99 and
every status or client error, including the configured 2-second notification
and 30-second claim deadlines. Do not omit locally throttled responses or
transport timeouts from the latency distribution. Successful responses must
be JSON and not redirects; when the endpoint rejects load, the expected signal
is JSON `PACKET_BUSY` with HTTP 503 and `Retry-After: 3`. The test checks
per-user/per-slot uniqueness, HTTP reply ↔ receipt reconciliation, same-key
replay, single ledger entry and exact account delta per claimant, and packet
budget conservation. This only probes one non-packet endpoint and is not a
main-site capacity or production release gate by itself.

To route claims to the production Next build in a separate local process while
leaving notification probes in the loopback adapter, first build the isolated
packet target as documented above, then run with `PACKET_LOAD_QA_STANDALONE=1`.
Use the same disposable database and never forward to a non-loopback origin.
Report both notification full-window percentiles and the smaller set physically
overlapping the claim burst. Compare successful grants, controlled busy
responses, connection failures, and total burst elapsed time separately: a
listener admitting fewer claims is not equivalent throughput.

An optional `PACKET_LOAD_QA_EDGE=1` (with standalone mode enabled) tests
a synthetic loopback admission layer, forwarding at most 10 concurrent packet
requests and returning local JSON 503 + Retry-After without retrying any
forwarded POST. It is not production proxy code. The notification adapter, QA
edge, and load generator share a host and event loop; overlap latency reflects
harness contention as well as the tested paths. The actual packet Next listener
has a separate PID, and its cap is not increased for this test.

The tests record requests offered, received/forwarded, locally rejected, and
all HTTP/transport outcomes. An unreceived request or response reset fails the
response gate even if every granted claim reconciles; no larger wave can be
reported as passing solely because MySQL arithmetic is correct. A comparable
production-like benchmark still needs separate load generators, the real edge
and main service, genuine mixed endpoint traffic and repeated matched runs.

For separate event loops, also set `PACKET_LOAD_QA_SPLIT=1`. The load driver,
mock admission edge, notification route adapter and actual Next packet listener
then run in four OS processes. All children stay on loopback and use only the
disposable DB. Response markers distinguish edge rejection from forwarded
responses. `PACKET_LOAD_QA_SIZES=50,100,50,100` repeats the same offered waves in
one run. This removes shared event-loop contention but not the shared host,
Windows loopback transport, or MySQL host effects. It still tests only one
main-service read route alongside packet claims.
