import { NextResponse } from 'next/server'
import { getProfileConnectionCounts } from '@/lib/profile-connections'
import { requireUser } from '@/lib/security'

export const dynamic = 'force-dynamic'

export async function GET() {
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const { following, followers } = await getProfileConnectionCounts(guard.user.id)
  return NextResponse.json({ viewerId: guard.user.id, following, followers }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}
