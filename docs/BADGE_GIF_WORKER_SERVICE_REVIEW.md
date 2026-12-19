# Badge GIF worker: opt-in service (review only)

Default Web/Instagram PM2 entries remain untouched. Do not install or enable the example during unrelated deploys. The normal Web code and additive migration can run with all GIF switches off; that is an internal deployment step, not a completed feature for users.

## Candidate and artifact

- Coordinated main snapshot d35c1961e2831f37e0814e9f73ae27752e0909b2; prior independent GIF draft 4a1d5098add7ee613da25f9e5434b167fb42abb0.
- Preserve upstream prescription SQL and existing public routes. Integrate topic branch by protected no-force push only after authorized sole-checkout handoff. Keep exact GIF SQL at 20261219230000. Any fresh migration conflict, unknown drift or stale current SHA stops the release.
- Do not manually fabricate .ecfc-release-sha. For this launcher generate that marker only from the existing protected deployment's verified immutable release object and compare it with public Web/Worker exact release. Verify bundled tsx/worker/FFmpeg and Gifsicle version. Do not point the launcher at mutable current symlink.
- Copy the launcher only from the approved artifact and root-owned unit. Validate service syntax on the target. Configure root-owned 0600 env separately. Use a dedicated disk quota for /var/lib/ecfc-badge-gif/spool (suggest initial 640 MiB, observed tests must inform sizing), dedicated service UID, measured CPU/memory/tasks. Set ECFC_BADGE_GIF_TMPDIR to that mount. Do not depend on tmpfs memory to hold oversized originals.
- Service database URL is explicit; cap Prisma at 1 or 2 and set provider per-role cap. Grant only required reads/updates on GIF queue. Protect shared deployment maintenance marker. Existing Web/Instagram continue using their existing env, service names and DB quotas.
- Separate private original/submitted outputs from public posters. Configure dedicated IAM principals and prefix-only permission; the worker poster principal uses existing poster CDN destination only when deliberately validated. Raw and ready require private policy; signing only ready. Never grant broad cloud permissions to bypass an ACL error.

## Technical switch order (one full deliverable)

Use production-equivalent QA synthetic assets first: exact public Web release, server-managed worker PID/release, approved private QA COS and separate approved test poster bucket, unsigned denied/signed eligible ready observed; synthetic admin can upload and attach, ordinary can only see eligible result; verify no hidden badge, raw origin or user original exposure. Isolated tests already run for real Nginx 44 MB and interruption, private storage-independent MySQL forced restart, transparent playback and 7 MB threshold, so don't redo them absent changed code/topology.

During official coordinated deployment: protected main full migration with all GIF switches off; verify exact main artifact and additive drift. Preflight dedicated worker using isolated env/service, verify process/role/pool and pause/lease behavior, enable only when stable. Enable admin upload and gallery detail in same coordinated release only after actual private provider route verified. Confirm gallery only loads static thumbnail on browse; one selected eligible detail authorizes one animation; old static remains. User's visual acceptance is after official release, not a separate gate.

Roll back: disable detail and upload, flag worker off/drain and stop service; retain verified associated objects, previous art and additive table. Do not auto-delete lease artifacts or roll back database. Capture initial/success/rollback SHA, main/Instagram and standalone PID/state, queue/lease and audit counters (no identity or signed links in logs), split DB quota, worker cgroup limits, and exact release proof.
