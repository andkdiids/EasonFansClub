import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runOfficialAvatarFrameCompensation } from '@/lib/official-frame-job'
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'no-store' }
export async function POST(request: Request) {
  const expected = process.env.DAILY_JOB_SECRET?.trim()
  const supplied = request.headers.get('x-daily-job-secret')?.trim()
  if (!expected) return NextResponse.json({ code: 'JOB_NOT_CONFIGURED' }, { status: 503, headers })
  if (!supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
    return NextResponse.json({ code: 'FORBIDDEN' }, { status: 403, headers })
  }
  try {
    const result = await runOfficialAvatarFrameCompensation()
    return NextResponse.json(result, { status: result.failures ? 503 : 200, headers })
  } catch (error) {
    console.error('[daily-job.official-avatar-frames]', error)
    return NextResponse.json({ code: 'RETRY_REQUIRED' }, { status: 503, headers })
  }
}
