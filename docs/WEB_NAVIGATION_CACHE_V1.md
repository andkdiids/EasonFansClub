# Web navigation cache and quick follow: implementation log

Base: `7dc3ccbda83b7a1375a57e2df4bec6fb03330b26`. This log describes the candidate, not a production release.

## Audit and cache policy

| Resource | Current candidate | Why |
| --- | --- | --- |
| Hashed JS/CSS | Keep Next.js hashed URLs and current deployment behavior. No Service Worker. | A general-purpose Service Worker can keep obsolete navigation documents and chunk references; no new offline authorization surface. |
| Three bundled fonts | Exact-path GET/HEAD allowlist, 1 hour of freshness and mandatory revalidation after expiry. | Static identical bytes, no session handling. Other assets and API paths retain their prior headers. Production CDN and actual 304 behavior still need verification. |
| Own profile posts | Session view metadata only: scoped owner/collection, 30-minute TTL, 12 entries; replay up to 8 pages with bounded concurrency, restoring scroll only after current API responses. | The former session snapshot contained entire post cards and used owner-only keys before authorization. Now no stale payload, and visitors never replay an owner's saved position. |
| Annual report | Server still authenticates and applies visibility on entry and export. The open reader already reuses its in-memory payload when swiping. Only one chapter number and an opaque owner/report-version scope persist, max 7 days; restart resets the cursor. | Payload can contain personal statistics, formerly visible community extracts, or other people's information. It must not be shown before another entry's authorization. Badge and avatar requests are deferred to adjacent chapters. |
| Session exit | Clear only operating view caches, not drafts or unrelated preferences. Receiver of the existing account-scoped logout broadcast also clears its own tab's view cache. | Cross-tab cleanup without shipping data over the broadcast. |
| Financial, reward, draw, inbox, authorization APIs | No change to request or server authority. | Correctness and authorization take precedence over offline availability. |
| Forum discovery | Same-document memory only, 20-second TTL, scoped by the server-verified viewer, up to eight entries and 1 MB encoded size. Delete, move, visibility change and logout invalidate affected views. | No replay after a different viewer, expiry, or a new browser document. Old persisted post/permission snapshots are discarded. Server still authorizes every write. |
| Salon selectors | Only published tours/concerts for public navigation: process-local read with 15-second freshness, maximum 45 seconds, single in-flight read, invalidated by confirmed catalog changes. Upload/editor/admin continue querying current catalog. | The cache has no viewer personalization. Changes coming from a separate origin instance may take up to the short expiry, in addition to existing HTTP policy. |
| Service Worker / IndexedDB | No Service Worker or broad persistence. IndexedDB version 1 only stores one opaque account/report-version key and chapter coordinate, expiring after 7 days; a different scope replaces the old slot. | Never caches private report data, private messages, tokens, financial actions, or any API responses in IndexedDB. Storage unavailable/corrupt falls back to a fresh reader; account-security settings clear local view positions with no effect on drafts. |

## Baseline evidence and outstanding gates

Repository inventory at baseline: 29 source files matched full-document navigation patterns, 28 storage, 66 routing, 275 network calls; no existing Service Worker. These pattern counts are not runtime performance or defects by themselves. Twenty pre-change profile/friends/Salon checks passed. HTTP baseline on both public hosts reported ETag plus `no-store` for a bundled font, `no-store` on the login redirect and live/health. URL/response timings and actual production startup/back performance have not been measured with equivalent isolated fixture sets yet. A 200 ms return is a target, not a reported result.

Local tests verified that clicking a quick action does not trigger row navigation, independent row requests can run concurrently, an error rolls back, and unfollow still requires confirmation. The new delayed-response browser test also verifies that legacy profile content never paints and that only the owner can restore the location.

Browser sample with an isolated 170 ms synthetic origin: Chromium desktop cold 353 ms / same-document warm back 15 ms; WebKit 390px cold 589 ms / warm back 131 ms; list calls 1 on cold and 0 on warm, another account triggers its own call. These timings compare cold/warm on the candidate, not a production or full before/after performance claim.

Still open: broader relationship entry points, real deployed route and asset performance, complete staged-release smoke suite, official CI, release evidence and dual-host verification. This candidate must not be marked shipped from targeted tests alone.
## Controlled baseline and candidate comparison

On Windows, bundled two original source files directly from commit 7dc3ccbda83b7a1375a57e2df4bec6fb03330b26 in memory. The candidate and baseline use an identical browser/viewport, synthetic API payload (248 bytes), 170 ms response delay and the same leave/remount path. Three samples per cell, median elapsed until the first visible board. The remount is a fixture for a list return, not a complete deployed Next.js route trace.

| Browser | Cold entry base / candidate | Warm return base / candidate | Reload base / candidate |
| --- | ---: | ---: | ---: |
| Chromium 1280px | 234 / 250 ms | 210 / 8 ms | 242 / 240 ms |
| WebKit 390px | 376 / 379 ms | 327 / 109 ms | 379 / 375 ms |

Each cold entry and reload still had one authoritative list request (248-byte fixture response body). The original made one repeat request on every warm return; the candidate made zero on all six warm returns. This demonstrates reduced repeat reads, not a measured production traffic/heap savings. The Chromium cold entry difference is not evidence of an improvement. Actual image reuse, realistic populated pages, CDN/edge transfer, total navigation duration, real mobile and heap still require independent measurements.

Quick relationship updates now share a single in-flight guard and same-document scoped confirmed result across the connection row, profile actions and compact check-in action. The connection-list tabs for the signed-in owner only re-query the canonical counts endpoint after a committed write; a short window coalesces simultaneous events, and abort plus matching response viewer blocks late/wrong-account receipts. This does not assert that everyone else's open tabs instantly refresh, or that the existing friends/search flows all use this mechanism yet.
