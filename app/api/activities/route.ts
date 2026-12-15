import { NextResponse } from 'next/server'
import { readActivityDiscovery, type ActivityDiscoveryStatus } from '@/lib/activity-discovery'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const raw = params.get('status')?.trim().toUpperCase()
  const status: ActivityDiscoveryStatus = raw === 'ONGOING' || raw === 'UPCOMING' || raw === 'ENDED' || raw === 'DRAFT' || raw === 'CANCELLED' ? raw : 'ALL'
  return NextResponse.json(await readActivityDiscovery({
    status,
    type: params.get('type')?.trim().toUpperCase(),
    query: params.get('q') ?? '',
    page: Number.parseInt(params.get('page') ?? '',10),
    pageSize: Number.parseInt(params.get('pageSize') ?? '',10),
  }))
}
