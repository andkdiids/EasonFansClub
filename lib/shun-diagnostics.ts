/**
 * 顺大师阶段化客户端诊断。
 *
 * 只记录排障必需的枚举 / 数值字段：请求 ID、服务端状态、事务确认与各个
 * 展示阶段、浏览器能力路径、错误类型。绝不记录 uid、昵称、头像、Cookie、
 * token、请求体或完整 URL。缓冲区有上限，服务端上报有明显失败时才触发。
 */

export const SHUN_DIAG_STAGES = [
  'request',
  'response',
  'transaction-confirmed',
  'settled-saved',
  'balance-updated',
  'attempts-updated',
  'inventory-updated',
  'dialog-native',
  'dialog-fallback',
  'display',
  'animation-start',
  'animation-end',
  'records-refresh',
  'normalize-failed',
  'render-error',
  'unhandled-error',
  'unhandled-rejection',
  'dialog-error',
  'recovery',
] as const

export type ShunDiagStage = (typeof SHUN_DIAG_STAGES)[number]

export type ShunDiagDetail = {
  requestId?: string
  statusHttp?: number
  transactionConfirmed?: boolean
  balanceUpdated?: boolean
  attemptsUpdated?: boolean
  inventoryUpdated?: boolean
  animationStarted?: boolean
  animationEnded?: boolean
  recordsRefreshed?: boolean
  cryptoPath?: 'native' | 'getRandomValues' | 'unavailable'
  dialogMode?: 'native' | 'fallback'
  errorName?: string
  errorStack?: string
  boundary?: string
}

export type ShunDiagEntry = {
  stage: ShunDiagStage
  at: number
  release: string
  ua: string
  detail: ShunDiagDetail
}

const BUFFER_KEY = 'ecfc-shun-diag'
const MAX_ENTRIES = 40
const MAX_STACK = 600

const CRITICAL: ReadonlySet<ShunDiagStage> = new Set<ShunDiagStage>([
  'normalize-failed',
  'render-error',
  'unhandled-error',
  'unhandled-rejection',
  'dialog-error',
  'recovery',
])

function release(): string {
  return process.env.NEXT_PUBLIC_RELEASE || 'unknown'
}

function sanitizeDetail(detail: ShunDiagDetail): ShunDiagDetail {
  const out: ShunDiagDetail = {}
  if (typeof detail.requestId === 'string') out.requestId = detail.requestId.slice(0, 80)
  for (const key of ['statusHttp'] as const) {
    if (Number.isFinite(detail[key])) out[key] = detail[key]
  }
  for (const key of [
    'transactionConfirmed', 'balanceUpdated', 'attemptsUpdated', 'inventoryUpdated',
    'animationStarted', 'animationEnded', 'recordsRefreshed',
  ] as const) {
    if (typeof detail[key] === 'boolean') out[key] = detail[key]
  }
  if (detail.cryptoPath === 'native' || detail.cryptoPath === 'getRandomValues' || detail.cryptoPath === 'unavailable') {
    out.cryptoPath = detail.cryptoPath
  }
  if (detail.dialogMode === 'native' || detail.dialogMode === 'fallback') out.dialogMode = detail.dialogMode
  if (typeof detail.errorName === 'string') out.errorName = detail.errorName.slice(0, 80)
  if (typeof detail.boundary === 'string') out.boundary = detail.boundary.slice(0, 80)
  if (typeof detail.errorStack === 'string') {
    // 去掉查询串（可能带临时凭据），再截断长度。
    out.errorStack = detail.errorStack.replace(/\?[^\s)]+/g, '?').slice(0, MAX_STACK)
  }
  return out
}

/** 当前环境的 UUID 实现路径，仅用于诊断，不参与业务逻辑。 */
export function detectCryptoPath(): ShunDiagDetail['cryptoPath'] {
  try {
    const webcrypto = globalThis.crypto
    if (webcrypto && typeof webcrypto.randomUUID === 'function') return 'native'
    if (webcrypto && typeof webcrypto.getRandomValues === 'function') return 'getRandomValues'
  } catch {
    /* noop */
  }
  return 'unavailable'
}

export function recordShunDiag(stage: ShunDiagStage, detail: ShunDiagDetail = {}): ShunDiagEntry {
  const entry: ShunDiagEntry = {
    stage,
    at: Date.now(),
    release: release(),
    ua: typeof navigator === 'undefined' ? 'server' : String(navigator.userAgent || '').slice(0, 200),
    detail: sanitizeDetail(detail),
  }
  try {
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
      console.debug('[shun-diag]', entry)
    }
    if (typeof sessionStorage !== 'undefined') {
      const previous = readShunDiagBuffer()
      const next = [...previous, entry].slice(-MAX_ENTRIES)
      sessionStorage.setItem(BUFFER_KEY, JSON.stringify(next))
    }
  } catch {
    /* 诊断失败绝不能影响业务 */
  }
  if (CRITICAL.has(stage)) void reportShunDiag(entry)
  return entry
}

export function readShunDiagBuffer(): ShunDiagEntry[] {
  try {
    if (typeof sessionStorage === 'undefined') return []
    const raw = sessionStorage.getItem(BUFFER_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.slice(-MAX_ENTRIES) : []
  } catch {
    return []
  }
}

/** 仅在关键阶段上报；失败静默，不重试、不阻塞任何顺取流程。 */
function reportShunDiag(entry: ShunDiagEntry): void {
  try {
    if (typeof fetch !== 'undefined') {
      void fetch('/api/shun-diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
        keepalive: true,
        cache: 'no-store',
      }).catch(() => undefined)
    }
  } catch {
    /* noop */
  }
}
