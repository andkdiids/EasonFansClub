import { settledShunOpponentId, shunOpponentNicknames } from './shun-settled-opponent'
import { Prisma } from '@prisma/client'
import { getShanghaiDateKey } from '@/lib/checkin'
import { prisma } from '@/lib/prisma'
import { getRegistrationFeeHistoryWindow } from '@/lib/registration-fee'
import { shunItemsFeatureEnabled } from './shun-item-config'
import { canServiceExistingShunPack } from './shun-pack-service-attestation'
import { readShunRecordPage, type ShunHistoryEntry } from './shun-master'

export const SHUN_WEB_PAGE_SIZE = 10
export type ShunInvestigationFilter = 'uninvestigated' | 'investigated'
type Round = Prisma.ShunMasterRoundGetPayload<object>
const effectSelect = { entryId: true, createdAt: true, amount: true,
  round: { select: { actorId: true, victimId: true } },
} as const
type Effect = Prisma.ShunItemRoundEffectGetPayload<{ select: typeof effectSelect }>
const asRound = (round: Round): ShunHistoryEntry => ({ kind: 'round', id: round.id, createdAt: round.createdAt, round })
const asEffect = (effect: Effect): ShunHistoryEntry => ({ kind: 'revenge', id: effect.entryId, createdAt: effect.createdAt, effect })
const order = (a: ShunHistoryEntry, b: ShunHistoryEntry) => b.createdAt.getTime() - a.createdAt.getTime()
  || (a.kind !== b.kind ? (a.kind === 'revenge' ? -1 : 1) : a.id === b.id ? 0 : a.id > b.id ? -1 : 1)

export async function shunOutgoingWebDay(userId: string, dateKey?: string, focus?: string, now = new Date()) {
  const today = getShanghaiDateKey(now)
  const day = dateKey || today
  const { start, end } = getRegistrationFeeHistoryWindow({ range: 'date', dateKey: day })
  const todayStart = getRegistrationFeeHistoryWindow({ range: 'today', now }).start
  if (!start || !end || !todayStart || start > todayStart) return null
  const owner = { actorId: userId }
  const revenge = { code: 'REVENGE' as const, round: { victimId: userId } }
  const enabled = shunItemsFeatureEnabled()
  const challengesEnabled = canServiceExistingShunPack()
  async function adjacent(createdAt: Prisma.DateTimeFilter, direction: 'asc' | 'desc') {
    const [r, e, c] = await Promise.all([
      prisma.shunMasterRound.findFirst({ where: { ...owner, createdAt }, orderBy: { createdAt: direction }, select: { createdAt: true } }),
      enabled ? prisma.shunItemRoundEffect.findFirst({ where: { ...revenge, createdAt },
        orderBy: { createdAt: direction }, select: { createdAt: true } }) : null,
      challengesEnabled ? prisma.shunExclusiveChallenge.findFirst({ where: { ...owner, createdAt },
        orderBy: { createdAt: direction }, select: { createdAt: true } }) : null,
    ])
    return [r, e, c].filter(row => row !== null).sort((left, right) =>
      (direction === 'asc' ? 1 : -1) * (left.createdAt.getTime() - right.createdAt.getTime()))[0] ?? null
  }
  const span = { gte: start, lt: end }
  const [rounds, effects, previous, next, focused, outgoing] = await Promise.all([
    prisma.shunMasterRound.findMany({ where: { ...owner, createdAt: span } }),
    enabled ? prisma.shunItemRoundEffect.findMany({ where: { ...revenge, createdAt: span }, select: effectSelect }) : [],
    day === today ? null : adjacent({ gte: end, lt: todayStart }, 'asc'),
    adjacent({ lt: start }, 'desc'),
    focus && !dateKey ? prisma.shunMasterRound.findFirst({ where: { ...owner, id: focus } }) : null,
    challengesEnabled ? prisma.shunExclusiveChallenge.findMany({
      where: { ...owner, createdAt: span }, take: 20,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, kind: true, status: true, actorChoice: true, targetId: true, expiresAt: true, createdAt: true },
    }) : [],
  ])
  const data = await readShunRecordPage(userId, 'out', [...rounds.map(asRound), ...effects.map(asEffect)].sort(order), focused && asRound(focused))
  const people = await shunOpponentNicknames(prisma, outgoing.map(row => settledShunOpponentId({ ...row, actorId: userId }, userId)))
  return { ...data, outgoingChallenges: outgoing.map(({ actorChoice, targetId, ...row }) => ({ ...row, answered: actorChoice !== null, opponentNickname: people.get(settledShunOpponentId({ ...row, actorId: userId, targetId }, userId) ?? '') })), day, today, previousDate: day === today ? null : (previous ? getShanghaiDateKey(previous.createdAt) : today),
    nextDate: next ? getShanghaiDateKey(next.createdAt) : null }
}

export async function shunIncomingWebPage(userId: string, filter: ShunInvestigationFilter, requestedPage: number, focus?: string, now = new Date()) {
  const investigated = filter === 'investigated'
  const enabled = shunItemsFeatureEnabled()
  const owner = { victimId: userId }
  const revenge = { code: 'REVENGE' as const, round: { actorId: userId } }
  const challengesEnabled = canServiceExistingShunPack()
  const challengeOwner = { targetId: userId }
  const waitingStatus = { status: 'WAITING' as const }
  const terminalStatus: Prisma.ShunExclusiveChallengeWhereInput = { status: { in: ['SETTLED', 'TIMED_OUT', 'CANCELLED'] } }
  const challengeFilter = investigated ? terminalStatus : waitingStatus
  const [uninvestigated, completed, reversals, focused, waitingChallenges, terminalChallenges] = await Promise.all([
    prisma.shunMasterRound.count({ where: { ...owner, result: null } }),
    prisma.shunMasterRound.count({ where: { ...owner, result: { not: null } } }),
    enabled ? prisma.shunItemRoundEffect.count({ where: revenge }) : 0,
    focus ? prisma.shunMasterRound.findFirst({ where: { ...owner, id: focus } }) : null,
    challengesEnabled ? prisma.shunExclusiveChallenge.count({ where: { ...challengeOwner, ...waitingStatus } }) : 0,
    challengesEnabled ? prisma.shunExclusiveChallenge.count({ where: { ...challengeOwner, ...terminalStatus } }) : 0,
  ])
  const counts = { uninvestigated: uninvestigated + waitingChallenges, investigated: completed + reversals + terminalChallenges }
  const total = counts[filter]
  const maxPage = Math.max(1, Math.ceil(total / SHUN_WEB_PAGE_SIZE))
  const page = Math.min(Math.max(requestedPage, 1), maxPage)
  const offset = (page - 1) * SHUN_WEB_PAGE_SIZE

  // Match live capture's candidate count, public-account check and hidden
  // golden candidate. The endpoint never emits candidate IDs or this SQL data.
  const eligibility = Prisma.sql`
    CASE WHEN JSON_TYPE(r.candidates) = 'ARRAY' AND JSON_LENGTH(r.candidates) IN (3,4)
      AND NOT EXISTS (
        SELECT 1 FROM JSON_TABLE(r.candidates, '$[*]' COLUMNS (ordinal FOR ORDINALITY, candidateId VARCHAR(191) PATH '$')) j
        LEFT JOIN User u ON u.id = j.candidateId COLLATE utf8mb4_unicode_ci AND u.status = 'ACTIVE' AND u.isDeleted = FALSE
        WHERE u.id IS NULL AND (r.goldenUntil <= ${now} OR j.ordinal <> COALESCE((
          SELECT MAX(k.ordinal) FROM JSON_TABLE(r.candidates, '$[*]' COLUMNS (ordinal FOR ORDINALITY, candidateId VARCHAR(191) PATH '$')) k
          WHERE k.candidateId COLLATE utf8mb4_unicode_ci <> r.actorId AND (r.goldenDecoyId IS NULL OR k.candidateId COLLATE utf8mb4_unicode_ci <> r.goldenDecoyId)
        ),0))
      ) THEN 1 ELSE 0 END`
  const rank = investigated ? Prisma.sql`0` : eligibility
  const resultFilter = investigated ? Prisma.sql`IS NOT NULL` : Prisma.sql`IS NULL`
  const revengeUnion = investigated && enabled ? Prisma.sql`
    UNION ALL SELECT e.entryId, e.createdAt, 1, 0, 0
    FROM ShunItemRoundEffect e INNER JOIN ShunMasterRound r ON r.id = e.roundId
    WHERE r.actorId = ${userId} AND e.code = 'REVENGE'` : Prisma.empty
  // Keep the existing challenge-first presentation, but include challenges in
  // the same page window as regular rounds instead of repeating 20 per page.
  const challengeStatusSql = investigated ? Prisma.sql`IN ('SETTLED', 'TIMED_OUT', 'CANCELLED')` : Prisma.sql`= 'WAITING'`
  const challengeUnion = challengesEnabled ? Prisma.sql`
    UNION ALL SELECT c.id, c.createdAt, 0, 0, 1
    FROM ShunExclusiveChallenge c WHERE c.targetId = ${userId} AND c.status ${challengeStatusSql}` : Prisma.empty
  const keys = await prisma.$queryRaw<Array<{ id: string; reversal: number | bigint; actionable: number | bigint; challenge: number | bigint }>>`
    SELECT q.id, q.reversal, q.actionable, q.challenge FROM (
      SELECT r.id, r.createdAt, 0 AS reversal, ${rank} AS actionable, 0 AS challenge
      FROM ShunMasterRound r WHERE r.victimId = ${userId} AND r.result ${resultFilter}
      ${revengeUnion}
      ${challengeUnion}
    ) q ORDER BY q.challenge DESC, q.actionable DESC, q.createdAt DESC, q.reversal DESC, q.id DESC
    LIMIT ${SHUN_WEB_PAGE_SIZE} OFFSET ${offset}`
  const normal = keys.filter(k => Number(k.challenge) === 0 && Number(k.reversal) === 0)
  const reverse = keys.filter(k => Number(k.reversal) === 1)
  const challengeKeys = keys.filter(k => Number(k.challenge) === 1)
  const [rounds, effects, challengeRows] = await Promise.all([
    normal.length ? prisma.shunMasterRound.findMany({ where: { ...owner, id: { in: normal.map(k => k.id) },
      result: investigated ? { not: null } : null } }) : [],
    reverse.length ? prisma.shunItemRoundEffect.findMany({
      where: { ...revenge, entryId: { in: reverse.map(k => k.id) } }, select: effectSelect,
    }) : [],
    challengeKeys.length ? prisma.shunExclusiveChallenge.findMany({
      where: { ...challengeOwner, ...challengeFilter, id: { in: challengeKeys.map(k => k.id) } },
      select: { id: true, kind: true, status: true, targetChoice: true, actorId: true, expiresAt: true, createdAt: true },
    }) : [],
  ])
  const rowMap = new Map([...rounds.map(r => [r.id, asRound(r)] as const), ...effects.map(e => ['revenge-' + e.entryId, asEffect(e)] as const)])
  const rows = keys.filter(k => Number(k.challenge) === 0).flatMap(k => { const row = rowMap.get(Number(k.reversal) ? 'revenge-' + k.id : k.id); return row ? [row] : [] })
  const availability = new Map(normal.map(k => [k.id, !investigated && Number(k.actionable) === 1]))
  const data = await readShunRecordPage(userId, 'in', rows, focused && asRound(focused), availability)
  const challengeMap = new Map(challengeRows.map(row => [row.id, row]))
  const incoming = challengeKeys.flatMap(key => { const row = challengeMap.get(key.id); return row ? [row] : [] })
  const people = await shunOpponentNicknames(prisma, incoming.map(row => settledShunOpponentId({ ...row, targetId: userId }, userId)))
  return { ...data, incomingChallenges: incoming.map(({ targetChoice, actorId, ...row }) => ({ ...row, answered: targetChoice !== null, opponentNickname: people.get(settledShunOpponentId({ ...row, actorId, targetId: userId }, userId) ?? '') })), page, maxPage, total, counts }
}
