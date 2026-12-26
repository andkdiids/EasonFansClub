import { prisma } from '@/lib/prisma'
import { isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'
import { POST_REVIEW_CONTROL_KEY, postReviewControlRecipients, reconcilePostReviewAggregate, registerPostReviewAggregateWake, wantsPostReviewAggregate } from '@/lib/post-review-aggregate'
import { emitRealtimeMany } from '@/lib/realtime'

// One production server worker, no client polling. The indexed pending event
// probe is separate from periodic permission/queue reconciliation; another
// server process may consume the same durable events but the DB control-row
// lock serializes the projection.
export function startPostReviewAggregateWorker() {
  if (!wantsPostReviewAggregate()) return () => {}
  let running = false
  let stopped = false
  let nextReconcileAt = 0
  let revision: string | null = null
  let previousRecipients: string[] = []
  const observeRevision = async () => {
    const control = await prisma.postReviewQueueEvent.findUnique({ where: { eventKey: POST_REVIEW_CONTROL_KEY }, select: { processedAt: true, checkpoint: true, state: true } })
    if (!control?.processedAt || control.checkpoint === revision) return
    const current = postReviewControlRecipients(control.state)
    // A different web process may have consumed the event. Invalidate local
    // sockets once per committed revision, including previous recipients.
    emitRealtimeMany(new Set([...previousRecipients, ...current]), 'notification')
    previousRecipients = current
    revision = control.checkpoint
  }
  const wake = async () => {
    if (stopped || running || isDeploymentDbMaintenanceHeld()) return
    running = true
    try {
      const now = Date.now()
      if (now < nextReconcileAt && !await prisma.postReviewQueueEvent.findFirst({
        where: { processedAt: null, kind: { in: ['ENTRY', 'EXIT'] } }, orderBy: { id: 'asc' }, select: { id: true },
      })) { await observeRevision(); return }
      if (stopped || isDeploymentDbMaintenanceHeld()) return
      const changed = new Set<string>()
      // Drain at most eight short transactions per wake, then yield. This is
      // bounded even under a sustained burst or another process holding work.
      for (let i = 0; i < 8 && !stopped && !isDeploymentDbMaintenanceHeld(); i++) {
        const result = await reconcilePostReviewAggregate()
        for (const id of result.changedRecipients) changed.add(id)
        if (result.processed < 32) break
      }
      nextReconcileAt = Date.now() + 30_000
      if (changed.size) emitRealtimeMany(changed, 'notification')
      await observeRevision()
    } catch (error) {
      // The durable event and aggregate update roll back together and remain
      // retryable. Log no post or recipient identifiers.
      console.error('[post-review-aggregate.reconcile.failed]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
    } finally { running = false }
  }
  let requested: ReturnType<typeof setTimeout> | undefined
  const unregister = registerPostReviewAggregateWake(() => {
    if (stopped || requested) return
    requested = setTimeout(() => { requested = undefined; void wake() }, 150)
    requested.unref?.()
  })
  const timer = setInterval(() => { void wake() }, 5000)
  timer.unref?.()
  void wake()
  return () => { stopped = true; clearInterval(timer); if (requested) clearTimeout(requested); unregister() }
}
