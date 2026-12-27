/** Pure projection for committed pharmacy draw results. No probability, ledger or grant mutations. */
export type PharmacyRankingKind = 'FORTUNE' | 'BLACK'
export type PharmacyRankingEvidence = 'VERIFIED' | 'HISTORICAL_INCOMPLETE'
export type PharmacyRankingTarget = Readonly<{ badgeId: string; hidden: boolean; limited: boolean }>
export type PharmacyRankingSnapshot = Readonly<{ evidence: PharmacyRankingEvidence; targets: readonly PharmacyRankingTarget[] }>
export type PharmacyRankingDraw = Readonly<{
  id: string
  /** Allocated by the server under the existing user/campaign transaction locks. */
  ordinal: number
  drawAt: string
  cost: number
  badgeId: string | null
  /** Existing grant result; not used to decide distinct collection progress. */
  duplicateReward: boolean
}>
export type PharmacyRankingState = Readonly<{
  evidence: PharmacyRankingEvidence
  actualDraws: number
  cost: number
  freeDraws: number
  singles: number
  fives: number
  tens: number
  obtainedTargetIds: readonly string[]
  obtainedBadgeIds: readonly string[]
  duplicateRewardDraws: number
  repeatedBadgeDraws: number
  firstDrawAt: string | null
  lastDrawAt: string | null
  completedAt: string | null
  completionOrdinal: number | null
}>

export const DEFAULT_PHARMACY_RANK_POINTS = [
  { through: 1, points: 100 }, { through: 2, points: 90 }, { through: 3, points: 80 },
  { through: 4, points: 70 }, { through: 5, points: 60 }, { through: 10, points: 50 },
  { through: 20, points: 30 }, { through: 50, points: 10 },
] as const
export type PharmacyRankingPointBand = Readonly<{ through: number; points: number }>

function integer(number: number, minimum = 0) {
  return Number.isSafeInteger(number) && number >= minimum
}
function validDate(date: string) {
  return typeof date === 'string' && Number.isFinite(Date.parse(date))
}
export function validatePharmacyRankingPoints(bands: readonly PharmacyRankingPointBand[]) {
  if (!Array.isArray(bands) || !bands.length || bands.length > 200) throw new Error('RANKING_INVALID_POINTS')
  let prior = 0
  let lastPoints = Number.MAX_SAFE_INTEGER
  return bands.map(band => {
    if (!band || !integer(band.through, prior + 1) || !integer(band.points) || band.points > lastPoints) throw new Error('RANKING_INVALID_POINTS')
    prior = band.through
    lastPoints = band.points
    return { through: band.through, points: band.points }
  })
}
export function pharmacyRankingPoints(rank: number, bands: readonly PharmacyRankingPointBand[] = DEFAULT_PHARMACY_RANK_POINTS) {
  if (!integer(rank, 1)) throw new Error('RANKING_INVALID_RANK')
  return bands.find(band => rank <= band.through)?.points ?? 0
}

export function emptyPharmacyRankingState(evidence: PharmacyRankingEvidence): PharmacyRankingState {
  return { evidence, actualDraws: 0, cost: 0, freeDraws: 0, singles: 0, fives: 0, tens: 0,
    obtainedTargetIds: [], obtainedBadgeIds: [], duplicateRewardDraws: 0, repeatedBadgeDraws: 0,
    firstDrawAt: null, lastDrawAt: null, completedAt: null, completionOrdinal: null }
}

/** One ordered committed batch, with gap/duplicate rejection. Persistence must transactionally claim the batch before calling. */
export function applyPharmacyRankingBatch(previous: PharmacyRankingState, snapshot: PharmacyRankingSnapshot, draws: readonly PharmacyRankingDraw[]): PharmacyRankingState {
  if (![1, 5, 10].includes(draws.length)) throw new Error('RANKING_INVALID_BATCH_SIZE')
  const targets = new Set(snapshot.targets.map(t => t.badgeId))
  if (targets.size !== snapshot.targets.length || snapshot.targets.some(t => !t.badgeId)) throw new Error('RANKING_INVALID_TARGETS')
  const obtained = new Set(previous.obtainedTargetIds)
  const badges = new Set(previous.obtainedBadgeIds)
  if ([...obtained].some(id => !targets.has(id))) throw new Error('RANKING_SNAPSHOT_MISMATCH')
  const ids = new Set<string>()
  const evidence = previous.evidence === 'VERIFIED' && snapshot.evidence === 'VERIFIED' ? 'VERIFIED' : 'HISTORICAL_INCOMPLETE'
  if (previous.completionOrdinal !== null && evidence !== 'VERIFIED') throw new Error('RANKING_LOCKED_EVIDENCE_CHANGE')
  let { actualDraws, cost, freeDraws, duplicateRewardDraws, repeatedBadgeDraws, firstDrawAt, lastDrawAt, completedAt, completionOrdinal } = previous
  for (const draw of draws) {
    if (!draw.id || ids.has(draw.id) || draw.ordinal !== actualDraws + 1 || !integer(draw.ordinal, 1) ||
        !integer(draw.cost) || !validDate(draw.drawAt) || draw.duplicateReward && !draw.badgeId) throw new Error('RANKING_DRAW_ORDER_OR_VALUE')
    ids.add(draw.id)
    actualDraws++
    cost += draw.cost
    if (!integer(cost)) throw new Error('RANKING_COST_OVERFLOW')
    if (draw.cost === 0) freeDraws++
    if (!firstDrawAt || Date.parse(draw.drawAt) < Date.parse(firstDrawAt)) firstDrawAt = draw.drawAt
    if (!lastDrawAt || Date.parse(draw.drawAt) > Date.parse(lastDrawAt)) lastDrawAt = draw.drawAt
    if (draw.badgeId) {
      if (draw.duplicateReward) duplicateRewardDraws++
      if (badges.has(draw.badgeId)) repeatedBadgeDraws++
      badges.add(draw.badgeId)
      // Badge owned before this campaign does not count until a successful draw of that badge.
      if (targets.has(draw.badgeId)) obtained.add(draw.badgeId)
    }
    if (evidence === 'VERIFIED' && completionOrdinal === null && targets.size > 0 && obtained.size === targets.size) {
      completionOrdinal = actualDraws
      completedAt = draw.drawAt
    }
  }
  return { evidence, actualDraws, cost, freeDraws, singles: previous.singles + Number(draws.length === 1),
    fives: previous.fives + Number(draws.length === 5), tens: previous.tens + Number(draws.length === 10),
    obtainedTargetIds: [...obtained].sort(), obtainedBadgeIds: [...badges].sort(), duplicateRewardDraws, repeatedBadgeDraws,
    firstDrawAt, lastDrawAt, completedAt, completionOrdinal }
}

/** Both boards share the same locked completion ordinal, never the current draw count after completion. */
export function pharmacyRankingScore(state: PharmacyRankingState, kind: PharmacyRankingKind): number | null {
  if (state.evidence !== 'VERIFIED' || state.actualDraws === 0) return null
  if (state.completionOrdinal !== null) {
    if (!integer(state.completionOrdinal, 1) || state.completionOrdinal > state.actualDraws) throw new Error('RANKING_INVALID_LOCK')
    return state.completionOrdinal
  }
  return kind === 'FORTUNE' ? null : state.actualDraws
}

/** No target id, hidden count, asset or song is ever returned by this summary. */
export function pharmacyRankingPublicProgress(state: PharmacyRankingState, snapshot: PharmacyRankingSnapshot) {
  const complete = state.evidence === 'VERIFIED' && state.completionOrdinal !== null
  const owned = new Set(state.obtainedTargetIds)
  const mayRevealTotal = snapshot.evidence === 'VERIFIED' && snapshot.targets.every(t => !t.hidden || owned.has(t.badgeId))
  return { collected: state.obtainedTargetIds.length, total: mayRevealTotal ? snapshot.targets.length : null, complete,
    evidence: state.evidence }
}
export type PharmacyRankingEntry = Readonly<{ userId: string; score: number; achievedAt: string }>
/** Reference implementation for tests and small sealed snapshots; live pagination/ranks must use indexed queries. */
export function pharmacyCompetitionRanks(entries: readonly PharmacyRankingEntry[], kind: PharmacyRankingKind) {
  if (entries.some(row => !integer(row.score, 1) || !validDate(row.achievedAt)) || new Set(entries.map(row => row.userId)).size !== entries.length) {
    throw new Error('RANKING_INVALID_ENTRIES')
  }
  const direction = kind === 'FORTUNE' ? 1 : -1
  const sorted = [...entries].sort((a, b) => direction * (a.score - b.score) || Date.parse(a.achievedAt) - Date.parse(b.achievedAt) || a.userId.localeCompare(b.userId))
  let rank = 0, prior: number | null = null
  return sorted.map((row, index) => {
    if (row.score !== prior) rank = index + 1
    prior = row.score
    return { ...row, rank }
  })
}

