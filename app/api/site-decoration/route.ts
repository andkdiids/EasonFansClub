import { NextResponse } from 'next/server'
import { readSitewideDecoration } from '@/lib/site-decoration-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// Shared runtime only; force authoritative fetch so another instance's publish or expiry is not CDN-stale.
const headers = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    return NextResponse.json(await readSitewideDecoration(), { headers })
  } catch {
    return NextResponse.json({ message: '暂时无法读取全站装扮' }, {
      status: 503, headers: { 'Cache-Control': 'no-store' },
    })
  }
}
