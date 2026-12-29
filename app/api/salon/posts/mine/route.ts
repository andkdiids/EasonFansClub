import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { getMySalonPosts } from '@/lib/salon'

export const dynamic = 'force-dynamic'

/** The same private owner-only list used by /salon/mine on Web. */
export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const posts = await getMySalonPosts(guard.user.id)
  return NextResponse.json({ ok: true, posts }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' },
  })
}
