import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'
import { parseEntertainmentTheme } from '@/lib/entertainment-theme'
import { readEntertainmentTheme, saveEntertainmentTheme } from '@/lib/entertainment-theme-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function GET() {
  const guard = await requireUser()
  if (!guard.user) return guard.response
  try {
    return NextResponse.json({ viewerId: guard.user.id, theme: await readEntertainmentTheme(guard.user.id) }, { headers })
  } catch {
    return NextResponse.json({ message: '暂时无法读取主题' }, { status: 503, headers })
  }
}

export async function PATCH(request: Request) {
  const denied = rejectInvalidRequestOrigin(request)
  if (denied) return denied
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  // A queued request from the prior account must not save using the replacement session.
  if (body?.viewerId !== undefined && body.viewerId !== guard.user.id) {
    return NextResponse.json({ message: '登录账号已变化，请重新打开娱乐天空' }, { status: 409, headers })
  }
  const theme = parseEntertainmentTheme(body?.theme)
  if (theme === undefined) return NextResponse.json({ message: '主题或颜色格式无效' }, { status: 400, headers })
  try {
    return NextResponse.json({ viewerId: guard.user.id, theme: await saveEntertainmentTheme(guard.user.id, theme) }, { headers })
  } catch {
    return NextResponse.json({ message: '主题暂时无法保存，请重试' }, { status: 503, headers })
  }
}
