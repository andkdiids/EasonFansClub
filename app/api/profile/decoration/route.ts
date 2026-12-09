import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'
import { parseDecorationPreferenceInput } from '@/lib/site-decoration'
import { DecorationError, readDecorationSnapshot, saveDecorationPreference } from '@/lib/site-decoration-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function GET() {
  const guard = await requireUser()
  if (!guard.user) return guard.response
  try {
    return NextResponse.json(await readDecorationSnapshot(guard.user.id), { headers })
  } catch {
    return NextResponse.json({ message: '暂时无法读取个人装扮' }, { status: 503, headers })
  }
}

export async function PATCH(request: Request) {
  const denied = rejectInvalidRequestOrigin(request)
  if (denied) return denied
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const input = parseDecorationPreferenceInput(await request.json().catch(() => null))
  if (!input) return NextResponse.json({ message: '装扮偏好无效' }, { status: 400, headers })
  try {
    return NextResponse.json(await saveDecorationPreference(guard.user.id, input), { headers })
  } catch (error) {
    return NextResponse.json({ message: error instanceof DecorationError ? error.message : '暂时无法保存个人装扮' },
      { status: error instanceof DecorationError ? error.status : 503, headers })
  }
}
