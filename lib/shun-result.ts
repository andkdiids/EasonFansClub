/**
 * 顺大师「服务端已成功」之后的权威结果与运行时归一化。
 *
 * 目标：即使响应里出现 undefined 的可选字段、空奖励、缺失头像或异常日期，
 * 结果组件也不会因为 .map/format 抛异常而把整个页面带入全局错误边界。
 * 归一化只做类型收敛与默认值补全，不改写金额、次数、道具等业务语义。
 */

export function isShunHistoryRecordId(value: unknown): value is string {
  return typeof value === 'string' && /^(?:revenge-)?[a-z0-9]{1,40}$/.test(value)
}

export type ShunPerson = { uid: number; nickname: string; avatarUrl: string | null }
export type ShunItemOutcome = { code: string; amount: number }
export type ShunUsedItem = { code: string; name: string }

export type NormalizedRound = {
  id: string
  recordKind?: 'REVENGE'
  amount: number
  takenAmount?: number
  cardSubsidy?: number
  recovered: number
  result: 'SUCCESS' | 'FAILED' | null
  createdAt: string
  goldenUntil: string
  person: ShunPerson | null
  canCapture: boolean
  hasLetter: boolean
  bonusAwarded: number
  hasCaptureLetter: boolean
  itemOutcomes: ShunItemOutcome[]
  usedItems: ShunUsedItem[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function normalizePerson(value: unknown): ShunPerson | null {
  const raw = asRecord(value)
  if (!raw) return null
  const uid = Number(raw.uid)
  if (!Number.isFinite(uid)) return null
  return {
    uid,
    nickname: asString(raw.nickname, '神秘 EF'),
    avatarUrl: typeof raw.avatarUrl === 'string' && raw.avatarUrl ? raw.avatarUrl : null,
  }
}

function normalizeItemOutcomes(value: unknown): ShunItemOutcome[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const raw = asRecord(entry)
    if (!raw) return []
    const code = asString(raw.code)
    if (!code) return []
    return [{ code, amount: asFiniteNumber(raw.amount) }]
  })
}

function normalizeUsedItems(value: unknown): ShunUsedItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const raw = asRecord(entry)
    if (!raw) return []
    const code = asString(raw.code)
    if (!code) return []
    return [{ code, name: asString(raw.name, code) }]
  })
}

/**
 * 把任意响应数据收敛成渲染安全的 Round。
 * 返回 null 仅表示响应根本不是对象（例如网关返回 HTML）；这种情况调用方
 * 仍必须把操作当作「服务端已确认成功」处理，只是显示静态提示。
 */
export function normalizeShunResult(value: unknown): NormalizedRound | null {
  const raw = asRecord(value)
  if (!raw) return null
  const outcome = raw.result
  return {
    id: asString(raw.id),
    ...(raw.recordKind === 'REVENGE' ? { recordKind: 'REVENGE' as const } : {}),
    amount: asFiniteNumber(raw.amount),
    ...(Number.isSafeInteger(raw.takenAmount) && raw.takenAmount === raw.cardSubsidy
      && Number(raw.cardSubsidy) > 0 && Number(raw.cardSubsidy) <= 7 && raw.amount === Number(raw.takenAmount) * 2
      ? { takenAmount: Number(raw.takenAmount), cardSubsidy: Number(raw.cardSubsidy) } : {}),
    recovered: asFiniteNumber(raw.recovered),
    result: outcome === 'SUCCESS' || outcome === 'FAILED' ? outcome : null,
    createdAt: asString(raw.createdAt),
    goldenUntil: asString(raw.goldenUntil),
    person: normalizePerson(raw.person),
    canCapture: raw.canCapture === true,
    hasLetter: raw.hasLetter === true,
    bonusAwarded: asFiniteNumber(raw.bonusAwarded),
    hasCaptureLetter: raw.hasCaptureLetter === true,
    itemOutcomes: normalizeItemOutcomes(raw.itemOutcomes),
    usedItems: normalizeUsedItems(raw.usedItems),
  }
}

/** 归一化整页记录，防止数组条目缺失字段时 rows.map 渲染抛错。 */
export function normalizeShunRecords(value: unknown): NormalizedRound[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const round = normalizeShunResult(entry)
    return round && round.id ? [round] : []
  })
}

/**
 * 日期格式化兜底：Invalid Date 在 Intl.DateTimeFormat.format 会抛 RangeError，
 * 旧 WebKit 错误信息尤其不友好。这里统一返回可读占位而不是抛异常。
 */
export function formatShunTime(formatter: Intl.DateTimeFormat, value: unknown): string {
  try {
    const date = new Date(asString(value))
    if (Number.isNaN(date.getTime())) return '时间未知'
    return formatter.format(date)
  } catch {
    return '时间未知'
  }
}

/** 权威结算结果的会话级快照：客户端在展示阶段崩溃后刷新仍可恢复结果。 */
const SETTLED_KEY = 'ecfc-shun-settled-result'
const settledKey=(owner:string)=>SETTLED_KEY+':'+encodeURIComponent(owner)

export type SettledSnapshot = {
  id: string
  amount: number
  sessionUserId?: string
  savedAt: number
}

export function saveSettledResult(result: NormalizedRound, sessionUserId?: string): void {
  try {
    if (typeof sessionStorage === 'undefined'||!sessionUserId) return
    const snapshot: SettledSnapshot = {
      id: result.id,
      amount: result.amount,
      sessionUserId,
      savedAt: Date.now(),
    }
    sessionStorage.setItem(settledKey(sessionUserId), JSON.stringify(snapshot))
  } catch {
    /* 隐私模式或存储配额耗尽：不影响已完成的顺取 */
  }
}

export function readSettledResult(sessionUserId?: string): SettledSnapshot | null {
  try {
    if (typeof sessionStorage === 'undefined'||!sessionUserId) return null
    // Older entries had an explicit owner on supported authenticated pages.
    // Read only an exact matching historical owner, never anonymous data.
    const key=settledKey(sessionUserId)
    const raw = sessionStorage.getItem(key)??sessionStorage.getItem(SETTLED_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SettledSnapshot>
    if (!parsed || typeof parsed.id !== 'string' || !Number.isFinite(Number(parsed.amount))) return null
    if (parsed.sessionUserId!==sessionUserId) return null
    // 只恢复最近 30 分钟内的结果，避免旧快照在后续访问中反复出现。
    if (!Number.isFinite(Number(parsed.savedAt)) || Date.now() - Number(parsed.savedAt) > 30 * 60 * 1000) {
      sessionStorage.removeItem(key)
      return null
    }
    return {
      id: parsed.id,
      amount: Number(parsed.amount),
      sessionUserId: typeof parsed.sessionUserId === 'string' ? parsed.sessionUserId : undefined,
      savedAt: Number(parsed.savedAt),
    }
  } catch {
    return null
  }
}

export function clearSettledResult(sessionUserId?:string): void {
  try {
    if(typeof sessionStorage==='undefined'||!sessionUserId)return
    sessionStorage.removeItem(settledKey(sessionUserId))
    const previous=JSON.parse(sessionStorage.getItem(SETTLED_KEY)??'null')
    if(previous?.sessionUserId===sessionUserId)sessionStorage.removeItem(SETTLED_KEY)
  } catch {
    /* noop */
  }
}
