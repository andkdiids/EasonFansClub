import type { AvatarFramePublicInfo } from './avatar-frame'
import { readBrowserAccountView, type BrowserAccountView } from './web-account-browser'

export type WebAccountRow = Readonly<{
  slotId: string
  uid: number
  nickname: string
  avatarUrl: string | null
  frame: AvatarFramePublicInfo | null
  current: boolean
  status: 'VALID' | 'EXPIRED'
  expiryReason?: 'TIME' | 'SECURITY'
  lastUsedAt?:string
}>

export type AccountSwitcherSnapshot = Readonly<{
  view: BrowserAccountView | null
  accounts: readonly WebAccountRow[]
  maxSlots: number
  canAdd?:boolean
}>

const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_-]{1,80}$/i.test(v)
const displayString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 256
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function safeImage(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096 || value.trim() !== value || value.includes('\\')) return null
  if (value.startsWith('/') && !value.startsWith('//')) return value
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? value : null
  } catch { return null }
}
function frameOf(value: unknown): AvatarFramePublicInfo | null {
  const f = record(value)
  if (!f || !id(f.frameId) || !displayString(f.name)) return null
  const imageUrl = safeImage(f.imageUrl)
  const { avatarScale, avatarOffsetX, avatarOffsetY, frameScale } = f
  if (!imageUrl || !finite(avatarScale) || !finite(avatarOffsetX) || !finite(avatarOffsetY) || !finite(frameScale)) return null
  return { frameId: f.frameId, name: f.name, imageUrl, avatarScale, avatarOffsetX, avatarOffsetY, frameScale }
}

export function parseAccountSwitcherSnapshot(reply: Readonly<{ code: string; ok: boolean; data?: unknown }>): AccountSwitcherSnapshot | null {
  const data = record(reply.data)
  if (!reply.ok || !data || typeof data.maxSlots !== 'number' || !Number.isInteger(data.maxSlots)
    || data.maxSlots < 1 || data.maxSlots > 20) return null
  if (reply.code === 'NOT_ENROLLED') return { view: null, accounts: [], maxSlots: data.maxSlots }
  if (reply.code !== 'OK') return null
  const view = readBrowserAccountView(data.view)
  if (!view || !Array.isArray(data.accounts) || data.accounts.length > 20) return null
  const accounts: WebAccountRow[] = []
  const seenSlots = new Set<string>()
  const seenUsers = new Set<number>()
  let active = false
  for (const raw of data.accounts) {
    const row = record(raw)
    if (!row || !id(row.slotId) || seenSlots.has(row.slotId) || typeof row.uid !== 'number' || !Number.isSafeInteger(row.uid)
      || row.uid <= 0 || seenUsers.has(row.uid) || !displayString(row.nickname) || typeof row.current !== 'boolean'
      || (row.status !== 'VALID' && row.status !== 'EXPIRED') || (active && row.current)) return null
    seenSlots.add(row.slotId)
    seenUsers.add(row.uid)
    active ||= row.current
    const expiryReason = row.status === 'EXPIRED' && (row.expiryReason === 'TIME' || row.expiryReason === 'SECURITY') ? row.expiryReason : undefined
    accounts.push({ slotId: row.slotId, uid: row.uid, nickname: row.nickname, avatarUrl: safeImage(row.avatarUrl),
      frame: frameOf(row.frame), current: row.current, status: row.status,...(expiryReason?{expiryReason}:{}),...(typeof row.lastUsedAt==='string'&&Number.isFinite(Date.parse(row.lastUsedAt))?{lastUsedAt:row.lastUsedAt}:{}) })
  }
  return { view, accounts, maxSlots: data.maxSlots,...(typeof data.canAdd==='boolean'?{canAdd:data.canAdd}:{}) }
}

/** A settings document never adopts a newly observed actor without a new document. */
export function snapshotForSettingsDocument(
  reply: Readonly<{ code: string; ok: boolean; data?: unknown }>,
  expected: Readonly<{ ownerId: string; uid: number; view: BrowserAccountView | null }> | Readonly<{ ownerId: null; uid: null; view: BrowserAccountView }>,
): AccountSwitcherSnapshot | null {
  const snapshot = parseAccountSwitcherSnapshot(reply)
  if (!snapshot) return null
  if (!expected.view) {
    const data = record(reply.data)
    return snapshot.view === null && data?.ownerId === expected.ownerId ? snapshot : null
  }
  if (!snapshot.view || snapshot.view.containerId !== expected.view.containerId ||
      snapshot.view.generation !== expected.view.generation) return null
  const current = snapshot.accounts.find((row) => row.current)
  if (expected.ownerId === null) return !current || current.status === 'EXPIRED' ? snapshot : null
  return current?.uid === expected.uid && current.status === 'VALID' ? snapshot : null
}