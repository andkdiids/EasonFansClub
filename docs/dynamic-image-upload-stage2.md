# Dynamic images V2 stage 2 — policy, quotas and existing admin media routes

Stacked on stage 1, not ready for production publication as a full V2 feature.
Uses existing SiteSetting storage and CAS revisions, audited admin config,
registry of modules and independent groups (members are exact authenticated user
IDs). Administrators are exempt from ordinary limits, but still subject to
global dynamic upload enable and existing synchronous transport/decoder budgets.
Only the four endpoint scopes avatar/background/feedback/today support
ordinary grants at this stage. The shared content upload cannot be trusted
to distinguish post/comment purpose without a server-signed target binding;
it remains denied to ordinary accounts even if an administrator configures a
future content module grant. Existing static image paths do not read new policy.

Quota reservation uses atomic SiteSetting CAS, Beijing day boundaries, daily
count/bytes, retained storage reservations, frequency and concurrent leases.
Failures with uncertain object storage results do not refund reserved capacity;
this is deliberately conservative until resource reconciliation and deletion
tracking exist. No existing account is automatically enabled or charged.

Existing admin site/hero/Angel Gift/activity/packet uploaders preserve original
GIF bytes. Existing explicit Animated WebP/APNG support in hero/site/Angel
Gift keeps legacy behavior if the global admin upload switch is enabled.
GIF hero movie posters remain rejected. Activity poster references preserve
their exact validated new source name, and static export can still render a
single poster image. GIF frame main image requires transparent square canvas
throughout, signed receipt and scope-bound immutable object. Existing creator
market and PNG particle editing remain unchanged. Existing GIF badge queue
only checks global permission before reserving a new job, not before viewing
or managing old jobs.

Open work: true server-bound post/comment upload scope; ordinary quotas for
other modules not attached; user-selection via UID search, separate resource
management/real storage usage and reconciliation instead of conservative
reservation; unlimited administrator multipart/resume and dedicated general
queue; other existing private topic submission and studio reference paths
need explicit compatibility design; remaining virtual assets, full rendering
pause and true per-frame crop; comprehensive device performance. No production
data, schema migration, runtime activation, or reward logic changed.

The dedicated CI creates a fresh isolated MySQL 8.0.46 container. The integration
test rejects all non-loopback/nonfixture database URLs; it creates only a
minimal SiteSetting table inside the synthetic test database.
