# Combined password red packets: release and rollback

All runtime controls default off during the initial reader rollout. Do not configure production values as part of
an initial compatible-reader rollout. The settlement
entrance and publication transaction can be exercised in isolated tests.
A successful run on the test gate is not proof that production is enabled.

## Rollout

1. Apply the additive nullable claim metadata/index migration through the
   standard release workflow. Do not run it against production manually.
2. Establish and record the compatible reader version on both domains and
   all relevant Web/Worker processes. Verify that every supported reader can
   show committed combination rewards and that unsupported clients cannot
   submit combined mutations. Ordinary red packets must remain unchanged.
3. The first protected follow-up for verified compatible reader
   e80b297cf92b3bb30cabc8aaa4a453486b761b09 exposes only draft creation. It
   does not authorize publication or settlement. Any explicit combined
   deployment setting takes priority; reverting only this follow-up through
   the standard release workflow restores the compatible reader without
   changing or deleting saved drafts.
4. The protected publishing release follows verified draft-stage SHA
   9b3cc88dacefd6fe3632dbcea67a2abb0a40073a. With no explicit overrides,
   publishing and claims are enabled together. Admins must still explicitly
   publish each draft. Do not issue a production test claim. Reverting this
   change restores the draft stage and preserves existing receipts.
5. For explicit activation, the server-side rollout key is
   REDEMPTION_PACKET_COMBINED_ROLLOUT=combined-reader-v1. Draft creation,
   new settlement, and publication then require their respective _DRAFTS,
   _CLAIMS, and _PUBLISH flags set to 1. Publishing also requires
   drafts and claims enabled. None of these flags affects historical recovery.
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
