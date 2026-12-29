import { NextResponse } from 'next/server'
import { currentMobileHomeHeroSlides } from '@/lib/mobile-home-hero'
import { getSiteAppearance } from '@/lib/site-config'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Public read-only projection of the existing admin-managed site.appearance Hero. */
export async function GET() {
  const appearance = await getSiteAppearance({ cache: 'no-store' })
  const slides = currentMobileHomeHeroSlides(appearance)
  return NextResponse.json(
    { imageUrl: slides[0]?.imageUrl ?? null, slides },
    { headers: { 'Cache-Control': 'public, no-store, max-age=0' } },
  )
}