import { NextResponse } from 'next/server'
import {
  FRIEND_DOCK_DIAG_STAGES,
  type FriendDockDiagDetail,
  type FriendDockDiagEntry,
} from '@/lib/friend-dock-diagnostics'
import { acceptFriendDockDiagReport } from '@/lib/friend-dock-diagnostics-store'
import { rejectInvalidRequestOrigin } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CRITICAL_STAGES = new Set(['body-collapsed', 'friends-error', 'render-error'])
const NUMERIC_DETAILS = [
  'panelHeight', 'bodyHeight', 'listHeight', 'viewportWidth', 'viewportHeight',
  'devicePixelRatio', 'statusHttp',
] as const
const BOOLEAN_DETAILS = [
  'supportsDvh', 'supportsSvh', 'supportsMin', 'supportsColorMix', 'supportsVisualViewport',
] as const

function parseDetail(value: unknown): FriendDockDiagDetail | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const detail: FriendDockDiagDetail = {}
  for (const key of NUMERIC_DETAILS) {
    if (Number.isFinite(raw[key])) detail[key] = Number(raw[key])
  }
  for (const key of BOOLEAN_DETAILS) {
    if (typeof raw[key] === 'boolean') detail[key] = raw[key] as boolean
  }
  if (raw.requestStatus === 'loading' || raw.requestStatus === 'ok' || raw.requestStatus === 'error') {
    detail.requestStatus = raw.requestStatus
  }
  if (typeof raw.errorName === 'string') detail.errorName = raw.errorName.slice(0, 80)
  if (typeof raw.boundary === 'string') detail.boundary = raw.boundary.slice(0, 80)
  if (typeof raw.errorStack === 'string') {
    detail.errorStack = raw.errorStack.replace(/\?[^\s)]+/g, '?').slice(0, 600)
  }
  return detail
}

export async function POST(request: Request) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  try {
    const text = await request.text()
    if (!text || text.length > 2400) return NextResponse.json({ ok: false }, { status: 400 })
    const parsed = JSON.parse(text) as Record<string, unknown>
    if (!CRITICAL_STAGES.has(String(parsed.stage))) return NextResponse.json({ ok: false }, { status: 400 })
    if (!FRIEND_DOCK_DIAG_STAGES.includes(parsed.stage as FriendDockDiagEntry['stage'])) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    const at = Number(parsed.at)
    if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 5 * 60 * 1000) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    const detail = parseDetail(parsed.detail)
    if (!detail) return NextResponse.json({ ok: false }, { status: 400 })
    const entry: FriendDockDiagEntry = {
      stage: parsed.stage as FriendDockDiagEntry['stage'],
      at,
      release: typeof parsed.release === 'string' ? parsed.release.slice(0, 64) : 'unknown',
      ua: typeof parsed.ua === 'string' ? parsed.ua.slice(0, 200) : '',
      detail,
    }
    const accepted = acceptFriendDockDiagReport(entry)
    if (!accepted) return NextResponse.json({ ok: false }, { status: 429 })
    console.warn('[friend-dock-diag-server]', entry.stage, entry.release, detail.errorName || '')
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }
}
