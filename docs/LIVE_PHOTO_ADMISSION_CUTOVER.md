# Live Photo conversion cutover

The bridge keeps the legacy transcode algorithm and adds an optional, local admission
gate around authenticated GET recovery, multipart POST creation/source persistence, and
the complete background worker operation. No schema migration or production configuration
change is part of the bridge. Leaving `LIVE_PHOTO_DEPLOY_GATE_DIR` unset preserves ordinary
operation. The CLI is not a Web route or public admin API.

## Only for an incompatible conversion cutover

1. Confirm one filesystem shared by **all** Web replicas and any processes that provide
   Live Photo recovery or conversion. Use a canonical absolute directory owned by the Web
   OS UID, mode 0700, under the protected deployment shared directory. Set the same
   `LIVE_PHOTO_DEPLOY_GATE_DIR` for every participating release/process. If there are multiple
   hosts without one suitable shared filesystem, this bridge is not a cross-host barrier.
2. Release the bridge alone with the **legacy** conversion logic as a normal no-schema
   release. Verify the Web runtime uses the exact bridge version and the configured
   gate. Independently prove that every older unguarded Web process has exited,
   including actual Next/Node descendants behind the PM2 launcher. A PM2 label,
   Instagram worker marker, or open/closed port alone is not proof. Do not proceed
   if the topology or gate configuration is unknown.
3. Under the existing release lock, as the same Web OS UID, run
   `pnpm exec tsx scripts/live-photo-admission.ts freeze` from the exact guarded release.
   Securely retain the returned token in the deployment session without printing it
   in public logs. The pause is shared across processes. Existing authenticated GET
   listing stays available, but it cannot trigger fresh recovery; new POST creation
   receives a retryable 503. Existing admitted work may continue.
4. With the same path, run `pnpm exec tsx scripts/live-photo-admission.ts check "$token"`
   until it exits 0 with `DRAINED`. Exit 2 means outstanding markers; all other nonzero
   statuses (including wrong token, ownership failure, or I/O exception) stop the
   cutover. Use a bounded release wait, not an unbounded loop. Markers are created
   before the pause is checked. A dead process can leave marker debt; do not remove
   markers on age or PID guess or proceed on an ambiguous result. Keep the pause and
   investigate via the authorized maintenance path. All new processes must use the same
   canonical path during the entire pause.
5. Switch to the tested conversion candidate under the same release lock, carrying the
   **same bridge**, and keeping the pause. Verify exact runtime version, replacement of
   the old converter processes, gate configuration, both public health endpoints and
   drain check again. Only after version and process proof run
   `pnpm exec tsx scripts/live-photo-admission.ts resume "$token"`. If aborting before
   candidate start, first prove the guarded legacy runtime is still the only active
   writer. For rollback after a switch, retain pause until the exact guarded rollback
   runtime is proven. Never roll back to an unguarded converter during cutover.

Thaw is a single rename that changes the recovery epoch. Already-accepted work that
had not started conversion can remain PENDING during pause; the first authenticated
GET after resume requeues it. Already-admitted work completes before drain, including
source or output storage and database calls. No pause is needed for ordinary updates.
The handler fixture combines actual GET/POST and the worker with isolated doubles for
authentication, database, and storage; it is not production, COS, or physical-device
verification.

### Private storage errors

Configured cutover mode records a separate private PUT marker before dispatch. The
fixed-length stream has one SDK HTTP attempt with a native transport timeout; the app
does not race that callback with its own timer. Acknowledged success or an explicit
authoritative COS rejection retires the marker. A timeout, lost response, unexpected
provider error, or process exit leaves it unresolved and keeps drain closed. Outside
configured cutover mode, ordinary storage behavior is unchanged.

A surviving marker is not proof of an object or permission to delete it. Investigate
its exact key and time through authorized COS request/object evidence and the relevant
asset state. A HEAD miss alone during an unresolved provider request is not proof.
Do not delete marker or media on age, PID guess, or a generic 5xx/timeout. If the
outcome cannot be established, abort the conversion cutover; retain the guarded
legacy revision and leave marker debt for a controlled follow-up.

If the host itself restarts during cutover, invalidate the old drain proof and recheck
the filesystem and exact process inventory under the deployment lock before continuing.
A closed local socket or vanished process is not a remote COS acknowledgment.
