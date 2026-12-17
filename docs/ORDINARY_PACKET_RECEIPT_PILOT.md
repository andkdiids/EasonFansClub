# Ordinary password packet receipt pilot

This candidate changes the ordinary points-only claim surface, not the
assignment, inventory, ledger, or reward mutation. No migration is needed.
Combined and non-pilot clients retain their existing protocol and output.
The pilot only covers fixed/random points packets with one share per owner
(no mixed badge, bonus bundle, tools, or multi-share packets).

Both REDEMPTION_PACKET_RECEIPT_PILOT=1 and an explicit bounded
REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS allowlist of internal account IDs
are required on each web instance. Never store or log the cohort in source
or a client payload. Use dedicated approved test accounts, a private
single-share packet with a small budget, and the normal release process.
Disable the switch to stop the trial; stale marked requests fail closed.
Do not switch the trial off or deploy a mixed backend version during live use.

- An HTTP success or mutation cannot reveal the amount on its own. The
  successful settlement response is discarded, and the exact owner claim
  and business-key ledger delta are checked after the transaction returns.
- On an unclear response, query the same original request once. No
  automatic claim retries. A later click first checks that same key; any
  retry uses that same idempotent key.
- If two devices race, the existing one-share quota and transaction lock
  prevent extra inventory or ledger writes. The losing device can recover
  the proven current owner's receipt without drawing again.
- A previously saved owner claim whose ledger does not verify remains
  counted against quota and has no displayed reward. After checking the
  receipt, recovery only changes the UI, never inventory or balance.
- Reusing a code must not retarget the original receipt key to a later
  packet. Historical owner receipts are looked up by their original IDs.
- This trial does not repair historical discrepancies, approve payouts,
  or resolve shared-resource performance and load-shedding.
