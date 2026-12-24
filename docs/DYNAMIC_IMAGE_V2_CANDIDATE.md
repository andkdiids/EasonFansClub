# Dynamic image V2 candidate – coverage and rollout constraints

This draft covers original-byte GIF upload, administrator and ordinary-user authorization, quota reservation, scoping and existing large original GIF queue. It does not represent completion of every 2026-12-18 specification requirement.

| Surface | Candidate coverage | Remaining |
| --- | --- | --- |
| Administrator self avatar/profile background | Existing editor confirms original GIF; larger sources use self-scoped chunks, worker never mutates profile, explicit self commit checks starting User/Profile URL, repeat commit idempotent and stale commit rejected. | No destructive animated crop; full-frame composition. Physical device and live COS validation. |
| Ordinary avatar/background | Actual GIF content detection, default-off, module grant and quotas; existing sync and static routes. | Configured limits exceeding sync decode/transport budgets not all supported. |
| Official avatar frame | Existing manager transparent GIF and large original queue; per-frame alpha, square frame canvas, signed owner/key/URL receipt. | Creator-marketplace source workflow not generalized; existing non-square PNG particle editor unchanged. |
| Badge | Existing BadgeGifAsset worker, resumable spool, owner/target, latest replacement and display safety. | Existing deployed 7 MB display target; original retained. |
| Forum post/draft/comment/notification reply/concert discussion | Trusted real entry, user/post/show scope, owner checks at publish/update/draft; reject scope reuse; ordinary default-off and module grants. | Administrator post-composer original GIF now supported; generic shared, reply and concert queues remain unsupported until target authority is preserved. |
| Feedback/Today | Existing synchronous GIF boundary and ordinary permissions/quotas; administrator large original routes and existing selectors; feedback submit/reply source ownership, Today user/admin distinct scope checked. | No ordinary large async flow; feedback original assets remain public under existing storage policy. |
| Activity/packet covers | Existing administrator cover uploader and shared queue; all frames validated before public URL, no reward or packet business mutation. | Physical device/COS acceptance; separate packet policy not independent for admin-only cover. |
| Site/home/page hero/Angel visual | Existing selectors, fixed purpose, exact original byte object; static/video/poster legacy retained. Angel uses virtual-gift policy. | Dedicated virtual item and system announcement image uploader is absent in current app; no speculative UI. |
| Private studio/topic submission/assets | Existing paths unchanged and ordinary dynamic grants not exposed. | Private visibility/ownership proof before enabling. |
| Resource administration/rendering | Persistent policy/group/limits and conservative usage; existing original immutable object paths; existing badge/exhibition renderer retained. | Whole-site metadata, resource/reference reconciliation, delete safety, visible-only renderer, dashboard and physical devices. |

## Safety envelope and rollout

- Ordinary uploads off by default; admin uploads independent of ordinary quota.
- Large queue remains default off (ACTIVITY_GIF_ASYNC_ENABLED=1 required in Web and existing normal media worker). Badge capability independently guarded. Release needs exact deployed worker, disk and COS configuration checks.
- Current infrastructure budget: 128 MiB original bytes, 500 frames / 4,194,304 pixels per frame / 200 million total pixels, 512 MiB pending queue, one processing lease, two active jobs per admin and free-disk floor. This does not fulfill unlimited admin file/resolution/frame support. Failed validation never silently degrades material.
- Known expired parts only; raw file remains. Routes/disk are not direct COS multipart. Resume ID retained in browser session storage, not guaranteed cross-browser or after closed page. Existing normal media worker reused; not separately measured cgroup/database pool.
- Original GIF bytes preserved rather than changing frame timing, colors, transparency, dimensions or duration. Validator failures never signal success. No new bucket/account or historic data/reward mutations.
- Isolated MySQL and browser emulation are not real-phone acceptance. Passing CI does not mean production deployment.

## Verified-file upload resource optimization (independent follow-up)

The normal media worker no longer reads the complete verified original into application memory before COS publication. SDK 3.0.0 supports ReadStream + explicit ContentLength and task cancellation; its internal retry excludes stream bodies. An ACL 403 retry uses a fresh stream after rechecking the private file's identity/size; other failures return to the bounded worker retry. A single total 120 second deadline cancels the SDK task and closes the file. No spool/data caps, storage account, deployment flags or queue semantics changed.

Executed Windows local loopback transport benchmark using the same actual SDK for both modes, independent child for every input/mode, sampled RSS every 5ms. The destination incrementally checks exact byte count and SHA-256. This is transport-only synthetic material, not full decoder, WAN or production performance.

| Original length | Buffer peak RSS delta | Stream peak RSS delta | Buffer elapsed | Stream elapsed |
| --- | ---: | ---: | ---: | ---: |
| 32 MiB | 97.2 MiB | 21.4 MiB | 140 ms | 93 ms |
| 64 MiB | 193.2 MiB | 37.2 MiB | 216 ms | 154 ms |
| 128 MiB | 384.8 MiB | 55.1 MiB | 396 ms | 283 ms |

All six received objects matched exact input SHA-256 and length. The 128 MiB sample measured approximately 86% lower incremental peak RSS. Results vary with system, GC and transport. Run locally: pnpm exec tsx scripts/qa-verified-cos-file-benchmark.ts. The script is loopback-only with synthetic credentials; no actual COS operation. Unit/integration regression additionally exercises real SDK ACL retry, error, timeout, cancellation, and validation failure paths.

A second run with explicit SDK before-send loopback enforcement also matched all six hashes: 32 MiB RSS delta 97.2 -> 24.7 MiB (179 -> 114 ms), 64 MiB 193.1 -> 51.9 MiB (267 -> 199 ms), and 128 MiB 385.0 -> 49.3 MiB (489 -> 311 ms).
