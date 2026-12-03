import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'
import {
  DEFAULT_DAILY_PRESCRIPTION_THEME,
  DAILY_PRESCRIPTION_THEMES,
  isDailyPrescriptionTheme,
} from '@/lib/daily-prescription-theme'
import { getUserDailyPrescriptionTheme, saveUserDailyPrescriptionTheme } from '@/lib/daily-prescription-theme-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function GET() {
  const guard = await requireUser()
  if (!guard.user) return guard.response

  const theme = await getUserDailyPrescriptionTheme(guard.user.id)
  return NextResponse.json(
    { theme, defaultTheme: DEFAULT_DAILY_PRESCRIPTION_THEME, themes: DAILY_PRESCRIPTION_THEMES },
    { headers: PRIVATE_HEADERS },
  )
}

export async function PATCH(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireUser()
  if (!guard.user) return guard.response

  const body = await request.json().catch(() => null) as { theme?: unknown } | null
  if (!body || !isDailyPrescriptionTheme(body.theme)) {
    return NextResponse.json({ message: '处方款式参数无效' }, { status: 400, headers: PRIVATE_HEADERS })
  }

  try {
    const theme = await saveUserDailyPrescriptionTheme(guard.user.id, body.theme)
    return NextResponse.json({ theme, message: '默认处方款式已更新' }, { headers: PRIVATE_HEADERS })
  } catch (error) {
    console.error('[daily-prescription-theme.api.update]', { userId: guard.user.id, error })
    return NextResponse.json({ message: '处方款式暂时无法保存，请稍后重试' }, { status: 503, headers: PRIVATE_HEADERS })
  }
}
