'use client'

import Link from 'next/link'
import { BadgeCenterPlaceholder } from './BadgeCenterPlaceholder'
import { useEffect, useState } from 'react'
import { BadgeExhibitionHall, type BadgeMuseumEquipmentOwner } from './BadgeExhibitionHall'
import { BadgeTaskCenter } from './BadgeTaskCenter'
import { BadgeYearReview } from './BadgeYearReview'
import { badgeContentMemory, type BadgeCenterSnapshot } from '@/lib/badge-center-memory'

function Pane({ content, previewOnly = false, equipmentOwner }: { content: BadgeCenterSnapshot; previewOnly?: boolean; equipmentOwner?: BadgeMuseumEquipmentOwner }) {
  if (content.kind === 'all') return <BadgeExhibitionHall key={equipmentOwner?.id ?? 'read-only'} gallery={content.gallery} previewOnly={previewOnly} equipmentOwner={equipmentOwner} />
  if (content.kind === 'tasks') return <BadgeTaskCenter initialTracking={content.result.tracking} initialRecommendations={content.result.recommendations} maxTracking={content.result.maxTracking} />
  const { review, year, isCurrent } = content
  return <section className="badge-center-page space-y-5">
    {review.availableYears.length ? <nav className="flex flex-wrap gap-2" aria-label="选择年度">{review.availableYears.map((item) => <Link key={item} href={`/badges/year-in-review?year=${item}`} aria-current={item === year ? 'page' : undefined} className={`rounded-full border px-3 py-2 text-xs font-black ${item === year ? 'border-brand-700 bg-brand-950 text-white' : 'border-sky-100 bg-white/80 text-brand-700'}`}>{item}</Link>)}</nav> : null}
    <BadgeYearReview key={year} review={review} isCurrent={isCurrent} />
  </section>
}

export function BadgeCenterContent({ scope, cacheKey, content, equipmentOwner }: { scope: string; cacheKey: string; content: BadgeCenterSnapshot; equipmentOwner?: BadgeMuseumEquipmentOwner }) {
  useEffect(() => {
    badgeContentMemory.put(scope, badgeContentMemory.open(scope), cacheKey, content)
    window.dispatchEvent(new CustomEvent('ecfc:badge-content-ready', { detail: content.kind }))
  }, [scope, cacheKey, content])
  return <Pane content={content} equipmentOwner={equipmentOwner} />
}

export function BadgeCenterPending({ scope, cacheKey }: { scope: string; cacheKey: string }) {
  const [cached, setCached] = useState<BadgeCenterSnapshot>()
  useEffect(() => {
    setCached(badgeContentMemory.get(scope, cacheKey))
    const clear = () => setCached(undefined)
    const expiration = window.setTimeout(clear, 4000)
    window.addEventListener('ecfc:navigation-cleared', clear)
    return () => {
      clearTimeout(expiration)
      window.removeEventListener('ecfc:navigation-cleared', clear)
    }
  }, [scope, cacheKey])
  return cached ? <div inert aria-busy="true" data-badge-preview="cached"><Pane content={cached} previewOnly /></div> : <BadgeCenterPlaceholder />
}
