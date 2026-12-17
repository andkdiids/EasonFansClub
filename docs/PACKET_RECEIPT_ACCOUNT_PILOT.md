# Account-scoped authoritative packet receipt pilot

The default is off. Both server-side `REDEMPTION_PACKET_RECEIPT_PILOT=1`
and a valid bounded `REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS` (up to 16
comma-separated internal account IDs; maximum cap, not a rollout suggestion)
are required on all web instances. Never put an allowlist in a public
environment variable, source, log, client payload or URL. The page supplies
an account-bound viewer scope only to members. The API always verifies the
authenticated current account and that scope before accepting an explicit
protocol-1 request. Legacy unmarked requests and the legacy component are
unchanged. No database migration, lock/fence, routing or pool configuration
changes are included.

Use only a newly created private, small-budget test packet for explicitly
approved accounts, one share per user. Check the exact owner receipt,
wallet entry, amount and inventory after each attempt. Do not infer a
rollback from a timeout. An ambiguous claim keeps the original browser key;
a retry uses that key. Only a verified committed receipt reveals a reward
in the pilot. Prior receipts with incomplete proof remain unconfirmed; the
pilot never credits, compensates or re-grants because of that. This does
not add a cross-device attempt fence and does not certify performance.

Disable only the pilot switch with the ordinary release procedure if any
receipt/ledger mismatch appears. A stale already-open pilot page fails
closed for protocol-1 requests after disablement. Pause the trial packet
and reconcile all original keys against the ledger before asking anyone
to retry. Leave committed entries intact. Keep all other packets and legacy
clients on their existing flow throughout.
