import { NextResponse } from 'next/server'
import { getPublicSalonOptions } from '@/lib/public-salon-options'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json(await getPublicSalonOptions(), {
    headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' },
  })
}
