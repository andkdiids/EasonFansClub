import { NextResponse } from 'next/server'
import { claimOfficialAvatarFrame, OfficialFrameClaimError } from '@/lib/official-frame-claim'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }
export async function POST(request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const auth = await requireUser()
  if (!auth.user) return auth.response
  const { frameId } = await params
  const input = await request.json().catch(() => null)
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(frameId) || !input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some(key => key !== 'expectedPoints') ||
    (input.expectedPoints !== undefined && (!Number.isSafeInteger(input.expectedPoints) || input.expectedPoints < 1))) {
    return NextResponse.json({ code: 'BAD_REQUEST' }, { status: 400, headers })
  }
  try {
    const result = await claimOfficialAvatarFrame({ frameId, userId: auth.user.id, trigger: 'manual', expectedPoints: input.expectedPoints })
    return NextResponse.json(result, { headers })
  } catch (error) {
    if (error instanceof OfficialFrameClaimError) return NextResponse.json({ code: error.code }, { status: error.status, headers })
    console.error('[official-avatar-frame.claim]', error)
    return NextResponse.json({ code: 'CLAIM_FAILED' }, { status: 500, headers })
  }
}
