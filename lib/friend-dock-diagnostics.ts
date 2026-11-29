/**
 * 活跃症面板阶段化客户端诊断。
 *
 * 只记录排障必需的枚举、尺寸和能力字段：打开 / 挂载 / 测量 / 数据状态 /
 * CSS 能力 / 错误类型。绝不记录 uid、昵称、头像、私信内容、Cookie、token、
 * 请求体或完整 URL。缓冲区有上限，关键异常才上报，失败静默。
 */

export const FRIEND_DOCK_DIAG_STAGES = [
  'open',
  'mount',
  'measure',
  'body-collapsed',
  'layout-fallback',
  'friends-loading',
  'friends-loaded',
  'friends-error',
  'render-error',
  'animation-start',
  'animation-end',
  'retry',
  'close',
] as const

export type FriendDockDiagStage = (typeof FRIEND_DOCK_DIAG_STAGES)[number]

export type FriendDockDiagDetail = {
  panelHeight?: number
  bodyHeight?: number
  listHeight?: number
  viewportWidth?: number
  viewportHeight?: number
  devicePixelRatio?: number
  supportsDvh?: boolean
  supportsSvh?: boolean
  supportsMin?: boolean
  supportsColorMix?: boolean
  supportsVisualViewport?: boolean
  requestStatus?: 'loading' | 'ok' | 'error'
  statusHttp?: number
  errorName?: string
  errorStack?: string
  boundary?: string
}

export type FriendDockDiagEntry = {
  stage: FriendDockDiagStage
  at: number
  release: string
  ua: string
  detail: FriendDockDiagDetail
}

const BUFFER_KEY = 'ecfc-friend-dock-diag'
const MAX_ENTRIES = 40
const MAX_STACK = 600

const CRITICAL: ReadonlySet<FriendDockDiagStage> = new Set<FriendDockDiagStage>([
  'body-collapsed',
  'friends-error',
  'render-error',
])

function release(): string {
  return process.env.NEXT_PUBLIC_RELEASE || 'unknown'
}

function sanitizeDetail(detail: FriendDockDiagDetail): FriendDockDiagDetail {
  const out: FriendDockDiagDetail = {}
  for (const key of [
    'panelHeight', 'bodyHeight', 'listHeight', 'viewportWidth', 'viewportHeight', 'statusHttp',
  ] as const) {
    if (Number.isFinite(detail[key])) out[key] = Math.round(Number(detail[key]))
  }
  if (Number.isFinite(detail.devicePixelRatio)) out.devicePixelRatio = Number(detail.devicePixelRatio)
  for (const key of [
    'supportsDvh', 'supportsSvh', 'supportsMin', 'supportsColorMix', 'supportsVisualViewport',
  ] as const) {
    if (typeof detail[key] === 'boolean') out[key] = detail[key]
  }
  if (detail.requestStatus === 'loading' || detail.requestStatus === 'ok' || detail.requestStatus === 'error') {
    out.requestStatus = detail.requestStatus
  }
  if (typeof detail.errorName === 'string') out.errorName = detail.errorName.slice(0, 80)
  if (typeof detail.boundary === 'string') out.boundary = detail.boundary.slice(0, 80)
  if (typeof detail.errorStack === 'string') {
    out.errorStack = detail.errorStack.replace(/\?[^\s)]+/g, '?').slice(0, MAX_STACK)
  }
  return out
}

export function recordFriendDockDiag(
  stage: FriendDockDiagStage,
  detail: FriendDockDiagDetail = {},
): FriendDockDiagEntry {
  const entry: FriendDockDiagEntry = {
    stage,
    at: Date.now(),
    release: release(),
    ua: typeof navigator === 'undefined' ? 'server' : String(navigator.userAgent || '').slice(0, 200),
    detail: sanitizeDetail(detail),
  }
  try {
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
      console.debug('[friend-dock-diag]', entry)
    }
    if (typeof sessionStorage !== 'undefined') {
      const next = [...readFriendDockDiagBuffer(), entry].slice(-MAX_ENTRIES)
      sessionStorage.setItem(BUFFER_KEY, JSON.stringify(next))
    }
  } catch {
    /* 诊断失败绝不能影响面板 */
  }
  if (CRITICAL.has(stage)) void reportFriendDockDiag(entry)
  return entry
}

export function readFriendDockDiagBuffer(): FriendDockDiagEntry[] {
  try {
    if (typeof sessionStorage === 'undefined') return []
    const raw = sessionStorage.getItem(BUFFER_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.slice(-MAX_ENTRIES) as FriendDockDiagEntry[] : []
  } catch {
    return []
  }
}

/** 仅关键异常上报；失败静默，不重试、不阻塞任何面板交互。 */
function reportFriendDockDiag(entry: FriendDockDiagEntry): void {
  try {
    if (typeof fetch !== 'undefined') {
      void fetch('/api/friend-dock-diagnostics', {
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
