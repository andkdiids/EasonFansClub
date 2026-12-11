# Shun escrow column: offline Phase A candidate

This is a schema-only candidate, not a Shun feature release. The protected Web
deploy workflow accepts the explicit manual shun-column-only mode on main with
the reviewed current-live SHA. Full and skip-db deployments of this marked
candidate are denied. It cannot update the release pointer, restart services,
activate the feature, or publish a candidate live SHA.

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

The schema-only runner holds the existing deploy flock, verifies protected
main, and verifies the same healthy Web/Worker SHA and process identities
before and after using the verified shared configuration for the Prisma
inspection and invocation. Interruption or disagreement requires review;
normal deployment rollback is not invoked.

The isolated matrix uses synthetic baseline history, exact new migration bytes,
real MySQL and Prisma, and a real concurrent metadata lock. A separate case
generates a prior app's own Prisma Client and tests actual authenticated Next.js
HTTP settlement before, after without restart, and after an old-artifact
restart. Require run results for the release SHA; none are production evidence.
