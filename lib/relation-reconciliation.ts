import { createHash, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { lockRelationPair, withRelationRetry } from './relation-lock'

type Tx = Prisma.TransactionClient
export async function readRelationPair(tx: Tx, a: string, b: string) {
  const ids = [a, b].sort()
  const [users, authority, follow, friendship, blocks] = await Promise.all([
    tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, isDeleted: true, Profile: { select: { userId: true } } }, orderBy: { id: 'asc' } }),
    tx.friendFollow.findMany({ where: { OR: [{ followerId: a, followedId: b }, { followerId: b, followedId: a }] }, orderBy: { id: 'asc' } }),
    tx.follow.findMany({ where: { OR: [{ followerId: a, followingId: b }, { followerId: b, followingId: a }] }, orderBy: { id: 'asc' } }),
    tx.friendship.findMany({ where: { OR: [{ userAId: a, userBId: b }, { userAId: b, userBId: a }] }, orderBy: { id: 'asc' } }),
    tx.block.findMany({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] }, select: { id: true, blockerId: true, blockedId: true }, orderBy: { id: 'asc' } }),
  ])
  return { users, authority, follow, friendship, blocks }
}
export type PairSnapshot = Awaited<ReturnType<typeof readRelationPair>>
export const relationFingerprint = (state: PairSnapshot) => createHash('sha256').update(JSON.stringify(state)).digest('hex')
export type ReconciliationEntry = {
  a: string; b: string; before: PairSnapshot; after: PairSnapshot
  classification: string; approvedEvidence: string | null
}
/** Plans never derive authority from a compatibility projection. Evidence is supplied separately. */
export async function planRelationPair(tx: Tx, a: string, b: string): Promise<ReconciliationEntry> {
  const [x, y] = [a, b].sort()
  const before = await readRelationPair(tx, x, y)
  const after = structuredClone(before)
  const valid = before.users.length === 2 && before.users.every(u => u.status === 'ACTIVE' && !u.isDeleted && u.Profile) && x !== y
  const safe = valid && !before.blocks.length
  after.follow = safe ? before.authority.map(row => before.follow.find(f => f.followerId === row.followerId && f.followingId === row.followedId) || {
    id: randomUUID(), createdAt: new Date(), followerId: row.followerId, followingId: row.followedId,
  }).sort((a, b) => a.id.localeCompare(b.id)) : []
  const mutual = safe && before.authority.some(r => r.followerId === x) && before.authority.some(r => r.followerId === y)
  after.friendship = mutual ? [before.friendship.find(r => r.userAId === x && r.userBId === y) || before.friendship[0] || {
    id: randomUUID(), createdAt: new Date(), userAId: x, userBId: y,
  }].map(row => ({ ...row, userAId: x, userBId: y })) : []
  return { a: x, b: y, before, after, approvedEvidence: null,
    classification: !valid ? 'INVALID_RELATION' : before.blocks.length ? 'BLOCKED_RELATION' : 'AMBIGUOUS_USER_INTENT' }
}
export async function reconcileRelationEntry(db: PrismaClient, entry: ReconciliationEntry, rollback = false) {
  if (!entry.approvedEvidence?.trim() || entry.classification === 'AMBIGUOUS_USER_INTENT') return 'QUARANTINED'
  // A modified plan may not insert/delete authority, alter users or bypass a block.
  const invariant = (s: PairSnapshot) => JSON.stringify([s.users, s.authority, s.blocks])
  if (invariant(entry.before) !== invariant(entry.after)) throw new Error('PLAN_CHANGES_AUTHORITY')
  return withRelationRetry(() => db.$transaction(async tx => {
    await lockRelationPair(tx, entry.a, entry.b)
    const actual = await readRelationPair(tx, entry.a, entry.b)
    const expected = rollback ? entry.after : entry.before
    const target = rollback ? entry.before : entry.after
    if (relationFingerprint(actual) === relationFingerprint(target)) return 'ALREADY_APPLIED'
    if (relationFingerprint(actual) !== relationFingerprint(expected)) return 'STALE_PLAN'
    // Validate reviewed forward state using the current authority, not editable plan assertions.
    if (!rollback) {
      const fresh = await planRelationPair(tx, entry.a, entry.b)
      const directions = (s: PairSnapshot) => JSON.stringify(s.follow.map(r => `${r.followerId}>${r.followingId}`).sort())
      const pairs = (s: PairSnapshot) => JSON.stringify(s.friendship.map(r => `${r.userAId}>${r.userBId}`).sort())
      if (directions(fresh.after) !== directions(target) || pairs(fresh.after) !== pairs(target)) throw new Error('INVALID_PROJECTION_PLAN')
    }
    const targetFollowIds = target.follow.map(r => r.id)
    await tx.follow.deleteMany({ where: { OR: [{ followerId: entry.a, followingId: entry.b }, { followerId: entry.b, followingId: entry.a }], id: { notIn: targetFollowIds } } })
    for (const row of target.follow) await tx.follow.upsert({ where: { id: row.id }, update: {}, create: { ...row, createdAt: new Date(row.createdAt) } })
    await tx.friendship.deleteMany({ where: { OR: [{ userAId: entry.a, userBId: entry.b }, { userAId: entry.b, userBId: entry.a }], id: { notIn: target.friendship.map(r => r.id) } } })
    for (const row of target.friendship) await tx.friendship.upsert({ where: { id: row.id }, update: { userAId: row.userAId, userBId: row.userBId }, create: { ...row, createdAt: new Date(row.createdAt) } })
    const settled = await readRelationPair(tx, entry.a, entry.b)
    if (relationFingerprint(settled) !== relationFingerprint(target)) throw new Error('PROJECTION_POSTCONDITION_FAILED')
    return 'APPLIED'
  }, { timeout: 15000, maxWait: 10000 }))
}
