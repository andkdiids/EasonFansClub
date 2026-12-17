# Composer mixed-media ordering (foundation only)

The writer is opt-in via `POST_COMPOSER_MEDIA_ORDER=1`; the mobile UI additionally needs `NEXT_PUBLIC_POST_COMPOSER_MEDIA_ORDER=1` at build time. Do not enable it until all Web and worker readers have the additive migration, and selecting, reordering, previewing, draft conflicts and edits are wired and tested. Old clients can omit the field.

The order is `{version:1,kinds:"VIV"}`. The already validated images and video IDs provide the occurrence within each kind. The same transaction writes images at their absolute positions and saves the durable intent. The worker acquires the intent then the post lock, validates the owner-bound assets and occupied positions, and commits exact video positions together with the existing publication transition. NULL denotes legacy rows; those still append after the existing maximum.

Rollback: disable writers first and keep the matching worker running until all ordered pending intents are drained or explicitly reconciled. Do not start an old worker against ordered pending intents. Preserve the nullable columns on rollback; the old application can ignore them after the queue is drained.

Local verification: Chromium mobile restores and reorders a mixed cloud draft; desktop resumes one and sends the original mixed order and draft CAS headers to a fixture API. The additive SQL was applied to isolated MySQL and the real worker kept V/I/V positions under concurrent reconciliation. Existing-post edits use retained PostMedia IDs and a server-computed edit revision. A stale edit is rejected without clearing local draft state; older clients that omit the order preserve existing video gaps. Real published UI end-to-end and physical-device acceptance are separate rollout gates.
