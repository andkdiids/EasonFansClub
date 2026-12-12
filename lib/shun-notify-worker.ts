import { SHUN_DEADLINE_BATCH, shunChallengeRetryAt } from './shun-challenge-retry'
import { canServiceExistingShunPack } from '@/lib/shun-pack-service-attestation'
import { prisma } from '@/lib/prisma'
import { runShunItemRewardSweep } from './shun-item-rewards'
import { runShunItemGrantSweep } from './shun-item-grants'
import { shunAdvanceExclusive, shunSendDueCaptureNotification, shunSendDueNotification } from '@/lib/shun-master'
import { SHUN_CAPTURE_NOTIFY_STATUS, SHUN_NOTIFY_STATUS } from '@/lib/shun-config'
import { isDbMaintenanceAllowed, isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'

/**
 * Deadline sweep for takes whose actor never chose a notification.
 *
 * A take settles immediately, so a victim could otherwise stay unnotified for
 * ever if the actor closes the tab, loses the network, kills the app or simply
 * walks away from the letter editor. Browser-side hooks (`beforeunload`,
 * `sendBeacon`) are best effort only and cannot be trusted for money movement,
 * so the decision is taken over by the server: any round still `PENDING` after
 * `notifyDueAt` is delivered as an ordinary notification inside the same
 * serialised transaction a player request would use.
 *
 * The sweep is idempotent: it re-reads the status under the settings row lock,
 * so a player who sends the letter a millisecond earlier still wins, and a
 * repeated run can never create a second notification.
 */

export const SHUN_NOTIFY_WORKER_INTERVAL_MS = 15_000
const SWEEP_BATCH = 25

export type ShunNotifySweepResult = {
  scanned: number
  delivered: number
  failed: number
  /** Capture-result notices delivered by the same pass (V5). */
  captureDelivered: number
  captureFailed: number
}

let sweeping = false
let exclusiveSweepInFlight = false

export async function runShunNotifySweepOnce(now = new Date()): Promise<ShunNotifySweepResult> {
  if (sweeping) return { scanned: 0, delivered: 0, failed: 0, captureDelivered: 0, captureFailed: 0 }
  sweeping = true
  try {
    const due = await prisma.shunMasterRound.findMany({
      where: { notifyStatus: SHUN_NOTIFY_STATUS.pending, notifyDueAt: { lte: now } },
      orderBy: { notifyDueAt: 'asc' },
      take: SWEEP_BATCH,
      select: { id: true },
    })
    let delivered = 0
    let failed = 0
    for (const { id } of due) {
      try {
        const outcome = await shunSendDueNotification(id)
        if (outcome.status === SHUN_NOTIFY_STATUS.plain) delivered += 1
      } catch (error) {
        failed += 1
        // The failed attempt is recorded outside the rolled-back transaction so
        // administrators can see the retry pressure even while the retry loop
        // is still running.
        await prisma.shunMasterRound.update({ where: { id }, data: { notifyAttempts: { increment: 1 } } })
          .catch(() => undefined)
        console.error('[shun-notify.worker.round-failed]', {
          roundId: id, errorName: error instanceof Error ? error.name : 'UNKNOWN',
        })
      }
    }
    // Capture results share the same window and the same serialised service, so
    // a capturer who closes the page can never leave the caught actor unaware.
    const dueCaptures = await prisma.shunMasterRound.findMany({
      where: { captureNotifyStatus: SHUN_CAPTURE_NOTIFY_STATUS.pending, captureNotifyDueAt: { lte: now } },
      orderBy: { captureNotifyDueAt: 'asc' },
      take: SWEEP_BATCH,
      select: { id: true },
    })
    let captureDelivered = 0
    let captureFailed = 0
    for (const { id } of dueCaptures) {
      try {
        const outcome = await shunSendDueCaptureNotification(id)
        if (outcome.status === SHUN_CAPTURE_NOTIFY_STATUS.plain) captureDelivered += 1
      } catch (error) {
        captureFailed += 1
        console.error('[shun-notify.worker.capture-failed]', {
          roundId: id, errorName: error instanceof Error ? error.name : 'UNKNOWN',
        })
      }
    }
    if (due.length || dueCaptures.length) {
      console.info('[shun-notify.worker.sweep]', {
        scanned: due.length, delivered, failed, captureScanned: dueCaptures.length, captureDelivered, captureFailed,
      })
    }
    return { scanned: due.length, delivered, failed, captureDelivered, captureFailed }
  } finally {
    sweeping = false
  }
}

export async function runExclusiveDeadlineSweep(now = new Date()) {
  if (exclusiveSweepInFlight || !canServiceExistingShunPack()) return
  exclusiveSweepInFlight = true
  try {
    // Convert only the known Shanghai-midnight rule on rows still waiting;
    // cap each sweep and retain any backoff already assigned by the worker.
    await prisma.$executeRaw`
      UPDATE ShunExclusiveChallenge
      SET retryAvailableAt = CASE WHEN retryAttempts = 0 THEN DATE_ADD(createdAt, INTERVAL 12 HOUR)
          ELSE GREATEST(retryAvailableAt, DATE_ADD(createdAt, INTERVAL 12 HOUR)) END,
          expiresAt = DATE_ADD(createdAt, INTERVAL 12 HOUR)
      WHERE status = 'WAITING'
        AND expiresAt = DATE_ADD(DATE(DATE_ADD(createdAt, INTERVAL 8 HOUR)), INTERVAL 16 HOUR)
        AND expiresAt <> DATE_ADD(createdAt, INTERVAL 12 HOUR)
      ORDER BY expiresAt, id LIMIT 25
    `
    // Keep a short worker grace so a timely complete request can reach the same write lock.
    const dueAt = new Date(now.getTime() - 5000)
    const due = await prisma.shunExclusiveChallenge.findMany({
      where: { status: 'WAITING', retryAvailableAt: { lte: now }, expiresAt: { lte: dueAt } },
      select: { id: true, retryAttempts: true, retryAvailableAt: true },
      orderBy: [{ retryAvailableAt: 'asc' }, { id: 'asc' }], take: SHUN_DEADLINE_BATCH,
    })
    for (const { id, retryAttempts, retryAvailableAt } of due) {
      try {
        // Claim with a persisted lease before settling. A competing worker or
        // a restarted process cannot retry it immediately, and poison rows
        // leave the head of the bounded queue without losing the game state.
        const claimed = await prisma.shunExclusiveChallenge.updateMany({
          where: { id, status: 'WAITING', retryAttempts, retryAvailableAt, expiresAt: { lte: dueAt } },
          data: { retryAttempts: Math.min(retryAttempts + 1, 1_000_000), retryAvailableAt: shunChallengeRetryAt(now, retryAttempts) },
        })
        if (claimed.count === 0) continue
        await shunAdvanceExclusive(id, null, () => now)
      } catch (error) {
        console.error('[shun-challenge.worker.settlement-failed]', { id, attempt: retryAttempts + 1,
          errorName: error instanceof Error ? error.name : 'UNKNOWN' })
      }
    }
  } finally {
    exclusiveSweepInFlight = false
  }
}

export function startShunNotifyWorker(isMaintenanceHeld = isDeploymentDbMaintenanceHeld) {
  let stopped = false
  const tick = () => {
    if (stopped) return
    if (!isDbMaintenanceAllowed(isMaintenanceHeld)) return
    void runShunItemRewardSweep().catch((error) => {
      console.error('[shun-item.worker.failed]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
    })
    // 全站道具发放分批推进：进程重启后从 PENDING 行继续，不依赖管理员页面。
    void runShunItemGrantSweep().catch((error) => {
      console.error('[shun-item.grant.worker.failed]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
    })
    void runExclusiveDeadlineSweep().catch((error) => {
      console.error('[shun-challenge.worker.sweep-failed]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
    })
    void runShunNotifySweepOnce().catch((error) => {
      console.error('[shun-notify.worker.failed]', {
        errorName: error instanceof Error ? error.name : 'UNKNOWN',
      })
    })
  }
  const heartbeat = setInterval(tick, SHUN_NOTIFY_WORKER_INTERVAL_MS)
  tick()
  return () => {
    stopped = true
    clearInterval(heartbeat)
  }
}
