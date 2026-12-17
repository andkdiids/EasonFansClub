# Shadow sample for rejected-post retention

This is an inactive, read-only library for tests and future review. It reads at most 200 due rows using the queue index and the database clock. It reports only counts. It is not a historical inventory, persistent metric, preview of storage bytes, cleanup authorization, or a production command; nothing invokes it automatically.

Before permanent cleanup, build a separately verified historical reminder/24-hour grace path, demonstrate exact ownership and complete live-and-draft reference checks, recheck current moderation and revision under write locks, and durably queue media cleanup after safely committing database changes. Never use this advisory sample to select rows for deletion.
