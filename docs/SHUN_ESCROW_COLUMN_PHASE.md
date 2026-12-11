# Shun escrow column: offline Phase A candidate

Do not deploy or merge this candidate until a separate protected workflow
implements the schema-only phase and proves it cannot use the standard full or
skip-db deployment path while the column is pending. This branch has no
production runner, activation, application switch, or database credentials.

Phase A adds only a default-zero, signed INT column through canonical Prisma
Migrate. MySQL's literal ALGORITHM=INSTANT forbids a table rebuild fallback.
The statement can still fail (for example on an unsupported table or a busy
metadata lock). SET SESSION lock_wait_timeout and ALTER run on the same Prisma
migration connection; the loopback QA explicitly verifies that behavior. An
exclusive metadata-lock queue can briefly stall old requests. Its timeout
does not imply zero query interruption.

The preflight verifies the SHA256 of each checked-in canonical migration against
the actual applied ledger. Only the reviewed column migration may be pending.
Unknown, incomplete, duplicated, or inconsistent rows fail closed. Never
change previous migration files, filter the canonical path, resolve or retry an
interrupted row automatically, or accept the column without successful ledger
evidence. No schema change is activated here.

Future protected Phase A wiring must hold the existing production deploy flock
and verify the immutable candidate and the current healthy Web/Worker SHA
before checking or migrating, use the same verified shared DATABASE_URL for
both check and Prisma invocation, and verify the old Web/Worker SHA again after.
It must not stop or restart the old processes or change the release symlink.

This candidate's isolated QA uses synthetic baseline history, the exact new
migration file, real MySQL and Prisma, a real concurrent metadata lock, and
ordinary inserts/credits with the old SQL shape. It is not an old Next.js HTTP
acceptance or a production snapshot. The actual old app with independently
generated Prisma client and authenticated HTTP must be verified before rollout.
