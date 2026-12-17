# Combined password red packets: release and rollback

This branch does not permit main-site combined activation. The settlement
entrance and publication transaction can be exercised in isolated tests only.
A successful run on the test gate is not proof that production is enabled.

## Rollout

1. Apply the additive nullable claim metadata/index migration through the
   standard release workflow. Do not run it against production manually.
2. Establish and record the compatible reader version on both domains and
   all relevant Web/Worker processes. Verify that every supported reader can
   show committed combination rewards and that unsupported clients cannot
   submit combined mutations. Ordinary red packets must remain unchanged.
3. Validate a separately staged claims/publication switch, off by default.
   After a combined packet is issued, old binaries without the compatible
   reader must not be restored: they cannot display combination receipts.
   Enable new claims and new publication only after rollback rehearsal,
   the authenticated Web tests and representative mixed-load measurements.
   Leave publication off until the claim path is verified.

## Recovery

- Stop new publication first, then disable new combination claims if needed;
  preserve the same-version read-only receipt route and own-history details.
- A different request key is not authorization to claim again. For an owner
  with an existing receipt, a new share requires the most recently verified
  receipt ID and a separate deliberate user action. Stale or missing IDs
  return the already verified receipt rather than taking inventory.
- Reconcile via the original packet ID, authenticated owner, and request key.
  Public code reuse never reassigns an existing receipt to a new packet.
- Restore only a reader-compatible version. Keep both nullable columns,
  indexes, and records intact. Never modify balances or reissue rewards as a
  rollback step.
- If a published reward asset is retired or cannot be issued, stop the
  affected packet; confirmed receipts remain. Do not silently substitute
  unbudgeted points or skip the original winner slot.
