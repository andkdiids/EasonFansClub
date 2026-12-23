type ClockWindow = { from?: string; until?: string }
const countKinds = ['CHECKIN_TOTAL', 'CHECKIN_STREAK', 'PRESCRIPTION', 'POST', 'COMMENT', 'DAILY_ALL_TASKS'] as const
type CountKind = (typeof countKinds)[number]
const modes = ['FREE', 'CONDITIONAL_CLAIM', 'CONDITIONAL_AUTO', 'ADMIN', 'ACTIVITY', 'REDEMPTION_CODE', 'POINTS'] as const
export type OfficialFrameCondition =
  | { kind: 'CHECKIN_DATE'; date: string }
  | { kind: CountKind; count: number }
  | { kind: 'GAME'; game: string; count: number }
  | { kind: 'BADGE' | 'ACTIVITY' | 'ANNUAL_MEMOIR_SHARE_APPROVED'; id: string }
  | { kind: 'MEMOIR'; year: number }
export type OfficialFrameOffer = {
  rotation: 'ALL' | 'ANY'
  mode: (typeof modes)[number]
  visible: boolean
  enabled: boolean
  eligibility: ClockWindow
  claims: ClockWindow
  conditions: OfficialFrameCondition[]
  points?: number
}
function invalid(): never { throw new RangeError('Invalid official avatar-frame offer') }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid()
  return value as Record<string, unknown>
}
function exact(row: Record<string, unknown>, keys: string[]) {
  if (Object.keys(row).some(key => !keys.includes(key))) invalid()
}
function validDay(key: unknown): key is string {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  const date = new Date(key + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key
}
function bounded(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) return invalid()
  return value
}
function reference(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(value)) return invalid()
  return value
}
function parseWindow(value: unknown): ClockWindow {
  const row = record(value)
  exact(row, ['from', 'until'])
  const inst = (v: unknown) => {
    if (v === undefined) return undefined
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(v) || !validDay(v.slice(0, 10)) || !Number.isFinite(Date.parse(v))) return invalid()
    return new Date(v).toISOString()
  }
  const from = inst(row.from)
  const until = inst(row.until)
  if (from && until && from >= until) return invalid()
  return { ...(from ? { from } : {}), ...(until ? { until } : {}) }
}
function parseCondition(value: unknown): OfficialFrameCondition {
  const row = record(value)
  const kind = row.kind
  if (kind === 'CHECKIN_DATE') {
    exact(row, ['kind', 'date'])
    if (!validDay(row.date)) return invalid()
    return { kind, date: row.date }
  }
  if (kind === 'GAME') {
    exact(row, ['kind', 'game', 'count'])
    return { kind, game: reference(row.game), count: bounded(row.count, 1, 3650) }
  }
  if (kind === 'BADGE' || kind === 'ACTIVITY' || kind === 'ANNUAL_MEMOIR_SHARE_APPROVED') {
    exact(row, ['kind', 'id'])
    return { kind, id: reference(row.id) }
  }
  if (kind === 'MEMOIR') {
    exact(row, ['kind', 'year'])
    return { kind, year: bounded(row.year, 2020, 2100) }
  }
  if (countKinds.some(item => item === kind)) {
    exact(row, ['kind', 'count'])
    return { kind: kind as CountKind, count: bounded(row.count, 1, 3650) }
  }
  return invalid()
}
function parseOffer(value: unknown): OfficialFrameOffer {
  const row = record(value)
  exact(row, ['rotation', 'mode', 'visible', 'enabled', 'eligibility', 'claims', 'conditions', 'points'])
  const { rotation, visible, enabled } = row
  if (rotation !== 'ALL' && rotation !== 'ANY') return invalid()
  if (typeof visible !== 'boolean' || typeof enabled !== 'boolean') return invalid()
  if (!modes.some(item => item === row.mode)) return invalid()
  const mode = row.mode as OfficialFrameOffer['mode']
  if (!Array.isArray(row.conditions) || row.conditions.length > 8) return invalid()
  const conditions = row.conditions.map(parseCondition)
  const conditional = mode === 'CONDITIONAL_CLAIM' || mode === 'CONDITIONAL_AUTO'
  if (conditional !== (conditions.length > 0)) return invalid()
  if ((mode === 'POINTS') !== (row.points !== undefined)) return invalid()
  const keys = conditions.map(rule => 'date' in rule ? rule.kind + rule.date : 'id' in rule ? rule.kind + rule.id : 'game' in rule ? rule.kind + rule.game : 'year' in rule ? rule.kind + rule.year : rule.kind)
  if (new Set(keys).size !== keys.length) return invalid()
  return { rotation, mode, visible, enabled, conditions, eligibility: parseWindow(row.eligibility), claims: parseWindow(row.claims),
    ...(mode === 'POINTS' ? { points: bounded(row.points, 1, 1000000) } : {}) }
}
export const officialFrameOfferSchema = {
  parse: parseOffer,
  safeParse(value: unknown): { success: true; data: OfficialFrameOffer } | { success: false } {
    try { return { success: true, data: parseOffer(value) } } catch { return { success: false } }
  },
}
export const SHANGHAI_OFFSET = 8 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
export function frameDayKey(date: Date) {
  return new Date(date.getTime() + SHANGHAI_OFFSET).toISOString().slice(0, 10)
}
export function frameDayStart(key: string) {
  if (!validDay(key)) return invalid()
  return new Date(Date.parse(key + 'T00:00:00Z') - SHANGHAI_OFFSET)
}
/** Counts the longest run of distinct existing qualifying check-ins, with no inferred days. */
export function bestFrameCheckinStreak(dayKeys: readonly string[]) {
  let prev = Number.NEGATIVE_INFINITY
  let streak = 0
  let best = 0
  for (const key of [...new Set(dayKeys)].sort()) {
    const value = frameDayStart(key).getTime()
    streak = value - prev === DAY ? streak + 1 : 1
    best = Math.max(streak, best)
    prev = value
  }
  return best
}
export function frameOfferIsClaimable(offer: OfficialFrameOffer, now: Date) {
  const clock = now.getTime()
  return offer.enabled && Number.isFinite(clock) &&
    (!offer.claims.from || clock >= Date.parse(offer.claims.from)) &&
    (!offer.claims.until || clock < Date.parse(offer.claims.until))
}
export async function evaluateOfficialFrameOffer(
  offer: OfficialFrameOffer,
  readEvidence: (rule: OfficialFrameCondition) => Promise<number>,
) {
  const progress = await Promise.all(offer.conditions.map(async rule => {
    const target = 'count' in rule ? rule.count : 1
    const value = await readEvidence(rule)
    const current = Number.isSafeInteger(value) && value >= 0 ? Math.min(value, target) : 0
    return { current, target, satisfied: current >= target }
  }))
  const eligible = progress.length
    ? (offer.rotation === 'ALL' ? progress.every(it => it.satisfied) : progress.some(it => it.satisfied))
    : offer.mode === 'FREE' || offer.mode === 'POINTS'
  return { eligible, progress }
}

export const OFFICIAL_FRAME_AUTO_SOURCE_LABEL = '\u8fbe\u6210\u6761\u4ef6\u81ea\u52a8\u53d1\u653e'
