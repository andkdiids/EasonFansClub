import { settledShunOpponentId, shunOpponentNicknames } from './shun-settled-opponent'
import type { Prisma, ShunExclusiveChallenge } from '@prisma/client'
import { applyChallengeChoice, challengeChoicesForViewer, challengeHold, escrowRelease,
  effectiveShunChallengeDeadline, isShunChallengeChoice, resolveChallenge, shunChallengeDeadline, type ChallengeKind, type ChallengeState } from './shun-challenge-state'
import { lockShunItemUsers, postShunItemMovement } from './shun-item-inventory'
import { shunDay } from './shun-master-rules'
import { SHUN_EXCLUSIVE_RULES } from './shun-pack-rules'
import { shunEscrowMovement, shunEscrowSnapshot } from './shun-escrow-movement'
import { createNotificationWithDb } from './notification-write'
import { shunChallengeTransferredAmount } from './shun-badge-progress'

type Tx = Prisma.TransactionClient
const maxBalance = 2_147_483_647
const requestKeyPattern = /^[a-zA-Z0-9_-]{16,64}$/

export async function readShunHeld(tx: Pick<Tx, 'shunExclusiveChallenge'>, userId: string, excludeChallenge?: string) {
  const where = { status: 'WAITING' as const, ...(excludeChallenge ? { id: { not: excludeChallenge } } : {}) }
  const [asActor, asTarget] = await Promise.all([
    tx.shunExclusiveChallenge.aggregate({ where: { ...where, actorId: userId }, _sum: { actorHold: true } }),
    tx.shunExclusiveChallenge.aggregate({ where: { ...where, targetId: userId }, _sum: { targetHold: true } }),
  ])
  return (asActor._sum.actorHold ?? 0) + (asTarget._sum.targetHold ?? 0)
}

async function recordEscrowMovement(tx: Tx, challengeId: string, userId: string,
  movement: ReturnType<typeof shunEscrowMovement>, now: Date) {
  const { kind, amount: stake, delta: netDelta, before, after } = movement
  await tx.shunEscrowMovement.create({ data: {
    challengeId, userId, kind, stake, netDelta, availableBefore: before.available, availableAfter: after.available,
    heldBefore: before.held, heldAfter: after.held, createdAt: now,
  } })
}

function releaseHeadroom(kind: ChallengeKind) {
  const hold = challengeHold(kind)
  if (kind === 'TRUST') return {
    actor: hold.actor + SHUN_EXCLUSIVE_RULES.trust.stake, target: hold.target + SHUN_EXCLUSIVE_RULES.trust.stake,
  }
  const guess = SHUN_EXCLUSIVE_RULES.guess
  return { actor: hold.actor + guess.base + guess.subsidy, target: hold.target + guess.reverseMax }
}

export class ShunExclusiveError extends Error {
  constructor(readonly code: 'INVALID' | 'BALANCE' | 'CONFLICT' | 'NOT_FOUND') { super(code) }
}

async function sendChallengeLetter(tx: Tx, row: ShunExclusiveChallenge, recipientId: string,
  event: 'INCOMING' | 'RESELECT' | 'RESULT') {
  const name = row.kind === 'TRUST' ? '信任' : '猜情寻'
  const content = event === 'INCOMING' ? '你收到一封神秘来信。请在12小时内完成应战，超时将自动判定对方胜利。'
    : event === 'RESELECT' ? '这一轮平局，请在来信剩余时间内重新选择。'
      : '挑战结果已出炉。打开来信可查看结果。'
  const role = recipientId === row.actorId ? 'actor' : 'target'
  await createNotificationWithDb(tx, { data: {
    type: 'SYSTEM', recipientId, title: name, content,
    link: '/shun-master?challenge=' + row.id,
    key: ['shun-challenge', row.id, row.round, event, role].join(':'),
  } })
}

function challengeState(row: ShunExclusiveChallenge): ChallengeState {
  const { kind, round, expiresAt, actorChoice, targetChoice } = row
  if ((actorChoice !== null && !isShunChallengeChoice(kind, actorChoice))
    || (targetChoice !== null && !isShunChallengeChoice(kind, targetChoice))) throw new Error('INVALID_STORED_SHUN_CHOICE')
  return { kind, round, expiresAt, actorChoice, targetChoice }
}

async function asViewer(tx: Tx, row: ShunExclusiveChallenge, viewerId: string) {
  const seat = viewerId === row.actorId ? 'actor' : viewerId === row.targetId ? 'target' : null
  if (!seat) throw new ShunExclusiveError('NOT_FOUND')
  const ownDelta = seat === 'actor' ? row.actorDelta : row.targetDelta
  const state = challengeState(row)
  const opponentId = settledShunOpponentId(row, viewerId)
  const opponentNickname = opponentId ? (await shunOpponentNicknames(tx, [opponentId])).get(opponentId) : undefined
  return { id: row.id, kind: row.kind, status: row.status, round: row.round, expiresAt: row.status === 'WAITING' ? effectiveShunChallengeDeadline(row.createdAt, row.expiresAt) : row.expiresAt, seat,
    ownDelta, ...(opponentNickname ? { opponentNickname } : {}), ...challengeChoicesForViewer(state, seat, row.status !== 'WAITING') }
}

export async function getShunExclusiveChallenge(tx: Tx, viewerId: string, id: string) {
  const row = await tx.shunExclusiveChallenge.findFirst({ where: { id, OR: [{ actorId: viewerId }, { targetId: viewerId }] } })
  if (!row) throw new ShunExclusiveError('NOT_FOUND')
  return asViewer(tx, row, viewerId)
}

type OpenChallenge = { actorId: string; targetId: string; kind: ChallengeKind; choice: unknown; requestKey: string }

/**
 * Internal only: the caller holds the Shun settings lock, and admit() checks
 * membership, balance-independent eligibility and shared quotas under the
 * participant locks. No client or route can call this without that policy.
 */
export async function openShunExclusiveChallenge(tx: Tx, input: OpenChallenge, now: Date,
  admit: (day: string) => Promise<{ usedExtra: boolean; configVersion: number }>) {
  const { actorId, targetId, kind, choice, requestKey } = input
  if (actorId === targetId || !requestKeyPattern.test(requestKey) || !isShunChallengeChoice(kind, choice)) {
    throw new ShunExclusiveError('INVALID')
  }
  await lockShunItemUsers(tx, [actorId, targetId])
  const prior = await tx.shunExclusiveChallenge.findUnique({ where: { actorId_requestKey: { actorId, requestKey } } })
  if (prior) {
    if (prior.targetId !== targetId || prior.initialChoice !== choice || prior.kind !== kind) throw new ShunExclusiveError('CONFLICT')
    return asViewer(tx, prior, actorId)
  }
  const day = shunDay(now)
  const { usedExtra, configVersion } = await admit(day)
  const expiresAt = shunChallengeDeadline(now)
  const hold = challengeHold(kind)
  const row = await tx.shunExclusiveChallenge.create({ data: {
    actorId, targetId, kind, requestKey, day, initialChoice: choice, actorChoice: choice, usedExtra,
    actorHold: hold.actor, targetHold: hold.target, expiresAt, retryAvailableAt: expiresAt, createdAt: now,
  } })
  const reserved = await postShunItemMovement(tx, {
    userId: actorId, code: kind, type: 'RESERVED', requestKey: 'challenge:' + row.id, day, configVersion,
  }, { exclusiveEscrow: true })
  if (reserved.duplicate) throw new ShunExclusiveError('CONFLICT')
  const capacity = releaseHeadroom(kind)
  for (const [id, amount, reserve] of [[actorId, hold.actor, capacity.actor], [targetId, hold.target, capacity.target]] as const) {
    const account = await tx.user.findUniqueOrThrow({ where: { id }, select: { points: true, shunEscrowHeadroom: true } })
    if (account.points < amount || account.points - amount + account.shunEscrowHeadroom + reserve > maxBalance) {
      throw new ShunExclusiveError('BALANCE')
    }
    const heldBefore = await readShunHeld(tx, id, row.id)
    const movement = shunEscrowMovement(shunEscrowSnapshot(account.points, heldBefore), 'HOLD', amount)
    await tx.user.update({ where: { id }, data: {
      points: { decrement: amount }, shunEscrowHeadroom: { increment: reserve },
    } })
    await recordEscrowMovement(tx, row.id, id, movement, now)
  }
  await sendChallengeLetter(tx, row, targetId, 'INCOMING')
  return asViewer(tx, row, actorId)
}

type MutableAction = { viewerId: string; choice: unknown; round: number; receivedAt?: Date } | null

/** Caller uses the same outer settings lock as open and existing Shun writes. */
export async function advanceShunExclusiveChallenge(tx: Tx, id: string, now: Date, action: MutableAction,
  refundExtra: (actorId: string, originalDay: string) => Promise<void>,
  canChargeTarget?: (targetId: string, originalDay: string) => Promise<boolean>,
  onTransferSettled?: (actorId: string, targetId: string) => void) {
  const first = await tx.shunExclusiveChallenge.findFirst({ where: {
    id, ...(action ? { OR: [{ actorId: action.viewerId }, { targetId: action.viewerId }] } : {}),
  } })
  if (!first) throw new ShunExclusiveError('NOT_FOUND')
  await lockShunItemUsers(tx, [first.actorId, first.targetId])
  let row = await tx.shunExclusiveChallenge.findUniqueOrThrow({ where: { id } })
  const viewerId = action?.viewerId ?? row.actorId
  if (row.status !== 'WAITING') return asViewer(tx, row, viewerId)
  const expiresAt = effectiveShunChallengeDeadline(row.createdAt, row.expiresAt)
  if (expiresAt.getTime() !== row.expiresAt.getTime()) {
    row = await tx.shunExclusiveChallenge.update({ where: { id }, data: { expiresAt, retryAvailableAt: expiresAt } })
  }
  const actionAt = action?.receivedAt && action.receivedAt <= now ? action.receivedAt : now
  let state = challengeState(row)
  if (action) {
    // A complete request received before the deadline remains timely while it waits for the write lock.
    // Late requests are read-only; only the deadline worker may adjudicate the timeout.
    if (actionAt >= expiresAt) return asViewer(tx, row, viewerId)
    const choice = applyChallengeChoice(state, row.actorId === viewerId ? 'actor' : 'target', action.choice, action.round, actionAt)
    if (choice.replayed) return asViewer(tx, row, viewerId)
    state = choice.state
  } else if (now < expiresAt) return asViewer(tx, row, viewerId)
  let resolution = resolveChallenge(state, action ? actionAt : now)
  const choices = { actorChoice: state.actorChoice, targetChoice: state.targetChoice }
  if (resolution.status === 'WAITING' || resolution.status === 'RESELECT') {
    const updated = await tx.shunExclusiveChallenge.update({ where: { id }, data: resolution.status === 'RESELECT'
      ? { round: resolution.round, actorChoice: null, targetChoice: null } : choices })
    if (resolution.status === 'RESELECT') {
      await sendChallengeLetter(tx, updated, row.actorId, 'RESELECT')
      await sendChallengeLetter(tx, updated, row.targetId, 'RESELECT')
    }
    return asViewer(tx, updated, viewerId)
  }

  // Admissions already reserve the target seat. Fail closed for old or inconsistent rows.
  if ((resolution.status === 'SETTLED' || resolution.status === 'TIMED_OUT')
    && resolution.fees.targetDelta < 0 && canChargeTarget && !await canChargeTarget(row.targetId, row.day)) {
    resolution = { status: 'CANCELLED', reason: 'TARGET_RECEIVE_LIMIT', refundItem: true, refundAttempt: true,
      fees: { actorDelta: 0, targetDelta: 0, subsidy: 0 } }
  }
  const hold = challengeHold(row.kind)
  if (row.actorHold !== hold.actor || row.targetHold !== hold.target) throw new Error('SHUN_EXCLUSIVE_ESCROW_MISMATCH')
  const credits = escrowRelease(row.kind, resolution.fees)
  const capacity = releaseHeadroom(row.kind)
  const reserve = await tx.shunItemEntry.findUniqueOrThrow({ where: { userId_type_requestKey: {
    userId: row.actorId, type: 'RESERVED', requestKey: 'challenge:' + id,
  } } })
  const refunded = resolution.status === 'CANCELLED'
  const movement = await postShunItemMovement(tx, {
    userId: row.actorId, code: row.kind, type: refunded ? 'RELEASED' : 'USED', requestKey: 'challenge:' + id,
    day: row.day, configVersion: reserve.configVersion,
  }, { exclusiveEscrow: true, consumePending: !refunded })
  if (movement.duplicate) throw new ShunExclusiveError('CONFLICT')
  if (refunded && row.usedExtra && shunDay(now) === row.day) await refundExtra(row.actorId, row.day)

  const logs: Prisma.PointLogCreateManyInput[] = []
  for (const [userId, held, credit, delta, seat, reserve] of [
    [row.actorId, hold.actor, credits.actor, resolution.fees.actorDelta, 'actor', capacity.actor],
    [row.targetId, hold.target, credits.target, resolution.fees.targetDelta, 'target', capacity.target],
  ] as const) {
    const current = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true, shunEscrowHeadroom: true } })
    if (current.shunEscrowHeadroom < reserve || credit > reserve) throw new Error('SHUN_ESCROW_HEADROOM_MISSING')
    const heldBefore = await readShunHeld(tx, userId)
    const audit = shunEscrowMovement(shunEscrowSnapshot(current.points, heldBefore), refunded ? 'RELEASE' : 'SETTLE', held, delta)
    await tx.user.update({ where: { id: userId }, data: {
      points: { increment: credit }, shunEscrowHeadroom: { decrement: reserve },
    } })
    await recordEscrowMovement(tx, id, userId, audit, now)
    if (delta) logs.push({
      userId, action: 'SHUN_STEAL', points: delta, before: audit.before.total, after: audit.after.total,
      reason: row.kind === 'TRUST' ? '顺大师 · 信任' : '顺大师 · 猜情寻',
      businessKey: 'shun-challenge:' + id + ':' + seat, dateKey: row.day, createdAt: now,
    })
  }
  if (logs.length) await tx.pointLog.createMany({ data: logs })
  const updated = await tx.shunExclusiveChallenge.update({ where: { id }, data: {
    ...choices, ...resolution.fees, status: resolution.status, settledAt: now, attemptRefunded: refunded,
  } })
  for (const recipientId of [row.actorId, row.targetId]) {
    if (recipientId === action?.viewerId && resolution.status !== 'TIMED_OUT') continue
    await sendChallengeLetter(tx, updated, recipientId, 'RESULT')
  }
  if ((updated.status === 'SETTLED' || updated.status === 'TIMED_OUT') &&
      !updated.attemptRefunded && shunChallengeTransferredAmount(updated) > 0) {
    onTransferSettled?.(updated.actorId, updated.targetId)
  }
  return asViewer(tx, updated, viewerId)
}
