'use client'

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { BadgeDetailDialog } from '@/components/BadgeCollectionPanel'
import { BadgeMuseumPreview } from '@/components/BadgeMuseumPreview'
import { getMuseumFoilMask } from '@/lib/badge-museum-foil-registry'
import './badgeMuseumHall.css'
import { BadgeImage, BadgeName } from '@/components/UserDisplayName'
import { orderMuseumBadges } from '@/lib/badge-museum'
import { canTrackBadgeView, type BadgeGalleryView, type BadgeView, type EquippedBadgeView } from '@/lib/badge-types'

import { rememberPublicBadgeEquipment } from '@/lib/public-badge-equipment-memory'

export type BadgeMuseumEquipmentOwner = { id: string; uid: number }
type Props = { gallery: BadgeGalleryView; previewOnly?: boolean; equipmentOwner?: BadgeMuseumEquipmentOwner; publicCollection?: boolean }
type MuseumView = 'all' | 'obtained'

function availabilityLabel(badge: BadgeView) {
  if (badge.availabilityStatus === 'ENDED') return '已绝版'
  if (badge.availabilityStatus === 'UPCOMING') return '即将开放'
  if (badge.availabilityStatus === 'AVAILABLE') return '限定'
  return null
}

const BadgeMuseumItem = memo(function BadgeMuseumItem({ badge, onOpen }: { badge: BadgeView; onOpen: (badge: BadgeView) => void }) {
  const hidden = badge.status === 'HIDDEN'
  const obtained = badge.status === 'OBTAINED'
  const limited = availabilityLabel(badge)
  return (
    <button
      type="button"
      className={`badge-museum-item ${obtained ? 'is-obtained' : ''} ${hidden ? 'is-hidden' : ''} ${badge.availabilityStatus === 'ENDED' ? 'is-ended' : ''}`}
      onClick={() => onOpen(badge)}
      aria-label={`${hidden ? '隐藏勋章' : badge.name}详情`}
    >
      <span className="badge-museum-item-image"><BadgeImage badge={badge} size="wall" grayscale={!obtained || badge.isGrayed} /></span>
      <span className="badge-museum-item-name">{hidden ? '???' : <BadgeName badge={badge} suspendMotion={!obtained} />}</span>
      {obtained ? <span className="badge-museum-item-state">{badge.isGrayed ? '暂时失效' : badge.isEquipped ? '佩戴中' : '已获得'}</span> : hidden ? <span className="badge-museum-item-state">隐藏勋章</span> : <span className="badge-museum-item-state">{limited || (badge.progress ? `${badge.progress.current}/${badge.progress.target}` : '未获得')}</span>}
      {limited ? <span className="badge-museum-item-tag">{limited}</span> : null}
    </button>
  )
})

function MuseumEmptyState() {
  return <div className="badge-museum-empty"><span className="badge-museum-empty-mark">✦</span><strong>展览馆正在布置中</strong><span>新的 E 院荣誉藏品即将陈列。</span></div>
}

function isEquipable(badge: BadgeView) {
  return badge.status === 'OBTAINED' && badge.isEnabled && badge.isWearable && !badge.isGrayed
}

// Pause only cards conservatively enclosed by an opaque detail panel, not the
// dimmed but still visible margins.
function useOccludedMuseumCards(wallRef: RefObject<HTMLDivElement | null>, selectedId: string | null) {
  useLayoutEffect(() => {
    const wall = wallRef.current
    const dialog = wall?.parentElement?.querySelector<HTMLElement>('.badge-detail-dialog[aria-modal="true"]')
    if (!selectedId || !wall || !dialog) return
    let frame = 0
    let covered = new Set<HTMLElement>()
    const clear = () => {
      for (const card of covered) card.removeAttribute('data-museum-occluded')
      covered.clear()
    }
    const update = () => {
      frame = 0
      const style = getComputedStyle(dialog)
      // Reject translucent themes rather than freezing visible artwork.
      if (!/^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/.test(style.backgroundColor) || style.opacity !== '1' || style.transform !== 'none') { clear(); return }
      const rect = dialog.getBoundingClientRect()
      const margin = Math.max(16, Number.parseFloat(style.borderRadius) || 0) + 8
      const next = new Set<HTMLElement>()
      // Read every rect first; then write only the changed attributes.
      for (const card of wall.querySelectorAll<HTMLElement>('.badge-museum-item')) {
        const box = card.getBoundingClientRect()
        if (box.width > 0 && box.height > 0 && box.left >= rect.left + margin && box.right <= rect.right - margin && box.top >= rect.top + margin && box.bottom <= rect.bottom - margin) next.add(card)
      }
      for (const card of covered) if (!next.has(card)) card.removeAttribute('data-museum-occluded')
      for (const card of next) if (!covered.has(card)) card.setAttribute('data-museum-occluded', '')
      covered = next
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !dialog.contains(event.target)) schedule()
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(wall)
    observer?.observe(dialog)
    window.addEventListener('resize',schedule)
    window.addEventListener('scroll',onScroll,{capture:true,passive:true})
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize',schedule)
      window.removeEventListener('scroll',onScroll,true)
      clear()
    }
  },[wallRef,selectedId])
}

export function BadgeExhibitionHall({ gallery: initialGallery, previewOnly = false, equipmentOwner, publicCollection = false }: Props) {
  const router = useRouter()
  const ownerUid = equipmentOwner?.uid
  useEffect(()=>{
    const refresh=()=>router.refresh?.()
    const changed=(event:StorageEvent)=>{if(event.key==='ecfc-badge-serial-update')refresh()}
    window.addEventListener('storage',changed);window.addEventListener('eason-badge-serial-updated',refresh)
    return()=>{window.removeEventListener('storage',changed);window.removeEventListener('eason-badge-serial-updated',refresh)}
  },[router])
  const [equippedIds, setEquippedIds] = useState<Set<string> | null>(null)
  const [equipmentError, setEquipmentError] = useState<{ id: string; message: string } | null>(null)
  const [equipmentBusy, setEquipmentBusy] = useState(false)
  const equipmentRequest = useRef<AbortController | null>(null)
  useEffect(() => () => equipmentRequest.current?.abort(), [])
  useEffect(() => {
    if (ownerUid === undefined || previewOnly) return
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ uid: number; equippedBadges?: EquippedBadgeView[] }>).detail
      if (detail?.uid === ownerUid && Array.isArray(detail.equippedBadges)) {
        setEquippedIds(new Set(detail.equippedBadges.map((badge) => badge.id)))
      }
    }
    window.addEventListener('eason-badge-updated', onChange)
    return () => window.removeEventListener('eason-badge-updated', onChange)
  }, [ownerUid, previewOnly])
  const gallery = useMemo(() => equippedIds ? {
    ...initialGallery,
    items: initialGallery.items.map((badge) => {
      const isEquipped = equippedIds.has(badge.id)
      return badge.isEquipped === isEquipped ? badge : { ...badge, isEquipped }
    }),
  } : initialGallery, [initialGallery, equippedIds])

  async function changeEquipment(badge: BadgeView, equip: boolean) {
    if (!equipmentOwner || previewOnly || !initialGallery.isAuthenticated || equipmentRequest.current || !isEquipable(badge)) return
    const request = new AbortController()
    equipmentRequest.current = request
    setEquipmentBusy(true)
    setEquipmentError(null)
    try {
      const response = await fetch('/api/users/me/badge/equip', {
        method: equip ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ badgeId: badge.id }),
        signal: request.signal,
      })
      const data = await response.json().catch(() => null) as { equippedBadges?: EquippedBadgeView[]; publicEquippedBadges?: EquippedBadgeView[] | null; message?: string } | null
      if (request.signal.aborted) return
      if (!response.ok || !Array.isArray(data?.equippedBadges)) throw new Error(data?.message || '佩戴状态更新失败')
      const { equippedBadges, publicEquippedBadges } = data
      if (Array.isArray(publicEquippedBadges)) rememberPublicBadgeEquipment(equipmentOwner.id, equipmentOwner.uid, publicEquippedBadges)
      window.dispatchEvent(new CustomEvent('eason-badge-updated', {
        detail: { uid: equipmentOwner.uid, equippedBadges, publicEquippedBadges, equippedBadge: equippedBadges[0] || null },
      }))
    } catch (error) {
      if (!request.signal.aborted) setEquipmentError({ id: badge.id, message: error instanceof Error ? error.message : '佩戴状态更新失败' })
    } finally {
      if (equipmentRequest.current === request) {
        equipmentRequest.current = null
        if (!request.signal.aborted) setEquipmentBusy(false)
      }
    }
  }
  const [view, setView] = useState<MuseumView>('all')
  const [requestedSeries, setSeriesFilter] = useState('all')
  const seriesFilter = gallery.series.some((entry) => entry.series.id === requestedSeries) ? requestedSeries : 'all'
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const wallRef = useRef<HTMLDivElement>(null)
  const selected = selectedId ? gallery.items.find((item) => item.id === selectedId && (item.visibility !== 'SECRET' || (gallery.isAuthenticated && view === 'obtained' && item.status === 'OBTAINED'))) ?? null : null
  useOccludedMuseumCards(wallRef, selected?.id ?? null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setSearch(params.get('q')?.slice(0, 80) ?? '')
    const initialView = params.get('view')
    setView(gallery.isAuthenticated && (initialView === 'obtained' || initialView === 'mine') ? 'obtained' : 'all')
    setSeriesFilter(params.get('series') ?? 'all')
    setSelectedId(previewOnly ? null : params.get('badge'))
  }, [gallery.isAuthenticated, previewOnly])

  const selectedTierItems = useMemo(() => selected?.tierGroupCode
    ? gallery.items
      .filter((item) => (view === 'obtained' || item.visibility !== 'SECRET') && item.tierGroupCode === selected.tierGroupCode)
      .sort((left, right) => (left.tierLevel || 0) - (right.tierLevel || 0))
    : [], [gallery.items, selected, view])

  const visibleItems = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('zh-CN')
    return gallery.items.filter((badge) => {
      if (view === 'all' && badge.visibility === 'SECRET') return false
      if (view === 'obtained' && badge.status !== 'OBTAINED') return false
      if (seriesFilter !== 'all' && badge.series?.id !== seriesFilter) return false
      if (!query || badge.status === 'HIDDEN') return !query || badge.name.toLocaleLowerCase('zh-CN').includes(query)
      return badge.name.toLocaleLowerCase('zh-CN').includes(query)
        || (badge.description || '').toLocaleLowerCase('zh-CN').includes(query)
        || (badge.series?.name || '').toLocaleLowerCase('zh-CN').includes(query)
    })
  }, [gallery.items, search, seriesFilter, view])

  const displaySeries = useMemo(() => gallery.series.filter((entry) => gallery.items.some((badge) => badge.series?.id === entry.series.id && badge.visibility !== 'SECRET' && (view === 'all' || badge.status === 'OBTAINED'))), [gallery.items, gallery.series, view])

  const sections = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; sortOrder: number; items: BadgeView[] }>()
    visibleItems.forEach((badge) => {
      const key = badge.series?.id || 'mystery'
      const current = groups.get(key) || {
        id: key,
        name: badge.series?.name || '神秘馆藏',
        sortOrder: badge.series?.sortOrder ?? 999999,
        items: [],
      }
      current.items.push(badge)
      groups.set(key, current)
    })
    return [...groups.values()]
      .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name, 'zh-CN'))
      .map((section) => ({ ...section, items: orderMuseumBadges(section.items) }))
  }, [visibleItems])

  const updateView = (next: MuseumView) => {
    setView(next)
    const params = new URLSearchParams(window.location.search)
    if (next === 'all' && selected?.visibility === 'SECRET') {
      setSelectedId(null)
      params.delete('badge')
    }
    if (next === 'all') params.delete('view')
    else params.set('view', next)
    const query = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
  }

  const updateSearch = (next: string) => {
    setSearch(next)
    const url = new URL(window.location.href)
    if (next) url.searchParams.set('q', next)
    else url.searchParams.delete('q')
    window.history.replaceState(null, '', url.pathname + url.search)
  }

  const updateSeriesFilter = (next: string) => {
    setSeriesFilter(next)
    const params = new URLSearchParams(window.location.search)
    if (next === 'all') params.delete('series')
    else params.set('series', next)
    window.history.replaceState(null, '', `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`)
  }

  const openBadge = useCallback((badge: BadgeView) => {
    setSelectedId(badge.id)
    const params = new URLSearchParams(window.location.search)
    params.set('badge', badge.id)
    window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`)
  }, [])

  const closeBadge = () => {
    setSelectedId(null)
    const params = new URLSearchParams(window.location.search)
    params.delete('badge')
    const query = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
  }

  return (
    <section className="badge-museum-page">
      <header className="badge-center-heading">
        <div className="badge-center-heading-stat" aria-label={publicCollection ? "公开获勋" : "我的勋章完成度"}>
          <span>{publicCollection ? "公开获得" : "我的勋章"}</span>
          <strong>{gallery.collectibleObtainedCount}{publicCollection ? null : <> <em>/ {gallery.collectibleTotal}</em></>}</strong>
          {publicCollection ? null : <small>完成度 {gallery.completionPercentage}%</small>}
        </div>
      </header>

      {!publicCollection ? <Link href="/angel-gift" className="badge-museum-angel-gift-entry">
        <span aria-hidden="true">✦</span>
        <span><strong>天使的礼物</strong><small>去药房执一味不知道名字的药。</small></span>
        <span aria-hidden="true">→</span>
      </Link> : null}

      <div className="badge-museum-toolbar">
        <label className="badge-museum-search"><span className="sr-only">搜索勋章</span><input value={search} onChange={(event) => updateSearch(event.target.value)} maxLength={80} placeholder="搜索勋章" /></label>
        {gallery.isAuthenticated ? <div className="badge-museum-view-filters" role="tablist" aria-label="展览筛选">
          <button type="button" role="tab" aria-selected={view === 'all'} onClick={() => updateView('all')}>全部</button>
          <button type="button" role="tab" aria-selected={view === 'obtained'} onClick={() => updateView('obtained')}>已获得</button>
        </div> : null}
      </div>
      <nav className="badge-museum-series-nav" aria-label="勋章系列导航">
        <button type="button" className={seriesFilter === 'all' ? 'is-active' : ''} onClick={() => updateSeriesFilter('all')}>全部系列</button>
        {displaySeries.map((entry, index) => <button type="button" key={entry.series.id} className={seriesFilter === entry.series.id ? 'is-active' : ''} onClick={() => updateSeriesFilter(entry.series.id)}>{String(index + 1).padStart(2, '0')} {entry.series.name}</button>)}
      </nav>

      {sections.length ? <div ref={wallRef} className="badge-museum-sections">{sections.map((section, sectionIndex) => {
        const completion = gallery.series.find((entry) => entry.series.id === section.id)
        return <section key={section.id} id={`badge-series-${section.id}`} className="badge-museum-series">
          <header className="badge-museum-series-header"><div className="badge-museum-series-title"><span className="badge-museum-series-number">{String(sectionIndex + 1).padStart(2, '0')}</span><div><h2>{section.name}</h2>{completion ? <p>{completion.percentage === null ? `已获得 ${completion.collected} 枚 · 尚未集齐` : `${completion.completed ? '系列完成 ✓' : `已获得 ${completion.collected} / ${completion.total}`} · ${completion.percentage}%`}</p> : <p>荣誉陈列</p>}</div></div>{completion?.reward ? <span className="badge-museum-reward">{completion.reward.status === 'HIDDEN' ? '完成奖励 · ???' : completion.reward.status === 'OBTAINED' ? '已解锁系列奖励' : '完成奖励 · 未解锁'}</span> : null}</header>
          <div className="badge-museum-cabinet badge-museum-compact-grid">{section.items.map((badge) => <BadgeMuseumItem key={badge.id} badge={badge} onOpen={openBadge} />)}</div>
        </section>
      })}</div> : <MuseumEmptyState />}

      {selected ? <BadgeDetailDialog badge={selected} museumPreview={selected.status !== 'HIDDEN' && !selected.isGrayed && selected.imageUrl ? (current)=>current.status!=='HIDDEN'&&!current.isGrayed&&current.imageUrl?<BadgeMuseumPreview key={current.id} name={current.name} imageUrl={current.imageUrl} maskUrl={getMuseumFoilMask(current.imageUrl)} serialEdition={current.serialEdition} motionBadgeId={current.hasMotion ? current.id : undefined} detailMotion />:null : undefined} tierItems={selectedTierItems} onClose={closeBadge} canEquip={Boolean(equipmentOwner) && !previewOnly && gallery.isAuthenticated && isEquipable(selected)} canTrack={gallery.isAuthenticated && canTrackBadgeView(selected)} refreshProgress={gallery.isAuthenticated} onEquip={() => void changeEquipment(selected, true)} onUnequip={() => void changeEquipment(selected, false)} busy={equipmentBusy} equipmentError={equipmentError?.id === selected.id ? equipmentError.message : undefined} /> : null}
    </section>
  )
}
