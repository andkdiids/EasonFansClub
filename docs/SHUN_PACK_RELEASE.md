# Shun pack: dark Phase B only

This branch deliberately leaves purchases, challenges, automatic defense,
deadline work, and player entry points off whenever NODE_ENV is production.
There is no activation workflow. Do not turn on production ledger writes from
this branch or use skip-db to bypass schema verification.

Prerequisite: independently prove the canonical standalone Phase A migration
succeeded. The protected main-only manual shun-pack-dark mode requires its
exact checksum, signed int default-zero column, no prior Phase B attempt, and
exactly the two review-pinned migration files pending. The established locked
current SHA and protected ref are checked. Read-only verification runs before
the build, immediately before stopping services, and again after the drain
before database writes. Normal full/skip-db/Phase A modes refuse this marked
source. Ambiguous errors are redacted and handled without an automatic
migration retry or ledger mutation.

For a second compatible dark release, both B rows must each be completed and
exact, with installed tables and their guard trigger bodies verified. The
canonical installed schema must have no differences from the candidate. Only
code-only source with unchanged schema and a real dark-B1 current target can
use the skip path; mixed, unfinished, corrupt and rolled-back states do not
qualify. This path does not change permanent rollback policy.

The legacy application remains the first dark release rollback reference while writes are off.
Do not authorize a later independently reviewed activation until guarded
rollback compatibility and the live rollout, settlement, audit, user privacy
and support paths are independently verified.
