# Dynamic image V2: stage 1 (draft candidate, not production-ready)

This stage covers bounded legacy multipart profile avatar/background, content,
feedback and today-image endpoints. Authenticated admin roles may store a
strictly decoded GIF exactly as received; the default policy denies ordinary
users, including when the GIF is mislabeled JPEG. No static conversion is
performed on GIF. Legacy static upload behavior is preserved. Existing badge
worker and avatar-frame PNG paths are not changed. The content endpoint is
shared across post and discussion surfaces, so no ordinary module grants are
activated until it has server-owned purpose binding.

The new immutable GIF object is stored using its true MIME and filename, not
the legacy source.webp layout. Existing URL owner checks remain, with an
explicit additional permitted source filename. Avatar GIF preview is centered
and has no destructive canvas crop; the original remains unmodified. Background
preview retains existing desktop/mobile composition transforms. No existing media
is changed or backfilled.

Not complete: all other upload and rendering surfaces (stickers and studio
have pre-existing separate feature semantics), admin persisted policy/ordinary
grants, upload quotas, admin large-file multipart/resumable upload, independent
queue and runtime isolation, resource metadata/reference management, GIF
thumbnail management, full adjustable avatar crop, full client-device and
performance coverage. Current endpoint transfer and synchronous validation
budgets remain in place until the large-file queue can safely replace them.
Do not publish this as the all-site V2 feature.
