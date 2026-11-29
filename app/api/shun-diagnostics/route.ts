import { NextResponse } from 'next/server'
import { SHUN_DIAG_STAGES, type ShunDiagDetail, type ShunDiagEntry } from '@/lib/shun-diagnostics'
import { acceptShunDiagReport } from '@/lib/shun-diagnostics-store'
import { rejectInvalidRequestOrigin } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CRITICAL_STAGES = new Set(['normalize-failed', 'render-error', 'unhandled-error', 'unhandled-rejection', 'dialog-error', 'recovery'])
const BOOLEAN_DETAILS = [
  'transactionConfirmed', 'balanceUpdated', 'attemptsUpdated', 'inventoryUpdated',
  'animationStarted', 'animationEnded', 'recordsRefreshed',
] as const

function parseDetail(value: unknown): ShunDiagDetail | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const detail: ShunDiagDetail = {}
  if (typeof raw.requestId === 'string') detail.requestId = raw.requestId.slice(0, 80)
  if (Number.isInteger(raw.statusHttp)) detail.statusHttp = Number(raw.statusHttp)
  for (const key of BOOLEAN_DETAILS) {
    if (typeof raw[key] === 'boolean') detail[key] = raw[key] as boolean
  }
  if (raw.cryptoPath === 'native' || raw.cryptoPath === 'getRandomValues' || raw.cryptoPath === 'unavailable') {
    detail.cryptoPath = raw.cryptoPath
  }
  if (raw.dialogMode === 'native' || raw.dialogMode === 'fallback') detail.dialogMode = raw.dialogMode
  if (typeof raw.errorName === 'string') detail.errorName = raw.errorName.slice(0, 80)
  if (typeof raw.boundary === 'string') detail.boundary = raw.boundary.slice(0, 80)
  if (typeof raw.errorStack === 'string') detail.errorStack = raw.errorStack.replace(/\?[^\s)]+/g, '?').slice(0, 600)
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
    if (!SHUN_DIAG_STAGES.includes(parsed.stage as (typeof SHUN_DIAG_STAGES)[number])) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    const at = Number(parsed.at)
    if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 5 * 60 * 1000) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    const detail = parseDetail(parsed.detail)
    if (!detail) return NextResponse.json({ ok: false }, { status: 400 })
    const entry: ShunDiagEntry = {
      stage: parsed.stage as ShunDiagEntry['stage'],
      at,
      release: typeof parsed.release === 'string' ? parsed.release.slice(0, 64) : 'unknown',
      ua: typeof parsed.ua === 'string' ? parsed.ua.slice(0, 200) : '',
      detail,
    }
    const accepted = acceptShunDiagReport(entry)
    if (!accepted) return NextResponse.json({ ok: false }, { status: 429 })
    console.warn('[shun-diag-server]', entry.stage, entry.release, detail.errorName || '')
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }
}
