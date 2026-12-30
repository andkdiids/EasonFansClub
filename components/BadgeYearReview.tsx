'use client'

import { useEffect, useRef, useState } from 'react'
import { BadgeDetailDialog } from '@/components/BadgeCollectionPanel'
import { BadgeMuseumPreview } from '@/components/BadgeMuseumPreview'
import { BadgeImage } from '@/components/UserDisplayName'
import { getMuseumFoilMask } from '@/lib/badge-museum-foil-registry'
import type { getBadgeYearReview } from '@/lib/badge-phase5'
import type { BadgeView } from '@/lib/badge-types'
import styles from './BadgeYearReview.module.css'

type Review = NonNullable<Awaited<ReturnType<typeof getBadgeYearReview>>>
type Collection = NonNullable<Review['collections']>
type Medal = Collection['records'][number] | Collection['series'][number]['badges'][number]
type Selection = 'year' | 'limited' | 'series' | number
const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' })
const formatDate = (value: string | null) => value ? date.format(new Date(value)) : '未收录'
const historyKey = '__easonBadgeReviewDrawer'

export function BadgeYearReview({ review, isCurrent }: { review: Review; isCurrent: boolean }) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const [limit, setLimit] = useState(24)
  const [detail, setDetail] = useState<BadgeView | null>(null)
  const [detailPending, setDetailPending] = useState(false)
  const [detailError, setDetailError] = useState('')
  const sheet = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLDialogElement>(null)
  const origin = useRef<HTMLElement | null>(null)
  const detailOrigin = useRef<HTMLElement | null>(null)
  const detailRequest = useRef<AbortController | null>(null)
  const direct = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const collection = review.collections
  const records = collection?.records ?? []
  const series = collection?.series ?? []
  const rarest = records.find((item) => item.recordId === collection?.rarestRecordId)
  const max = Math.max(...review.months.map((item) => item.count), 1)

  function clearDetail() {
    detailRequest.current?.abort()
    detailRequest.current = null
    preview.current?.close()
    setDetail(null)
    setDetailPending(false)
    setDetailError('')
  }

  useEffect(() => {
    const onPop = () => {
      detailRequest.current?.abort()
      detailRequest.current = null
      preview.current?.close()
      setDetail(null)
      setDetailPending(false)
      setDetailError('')
      setSelection(null)
      sheet.current?.close()
      origin.current?.focus({ preventScroll: true })
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      detailRequest.current?.abort()
    }
  }, [])

  useEffect(() => { if (detail && !preview.current?.open) preview.current?.showModal() }, [detail])

  function open(next: Selection, trigger: HTMLElement) {
    origin.current = trigger
    direct.current = false
    setLimit(24)
    setSelection(next)
    clearDetail()
    if (!sheet.current?.open) {
      window.history.pushState({ ...window.history.state, [historyKey]: true }, '')
      sheet.current?.showModal()
    }
    if (body.current) body.current.scrollTop = 0
    closeButton.current?.focus({ preventScroll: true })
  }

  function close() {
    clearDetail()
    if (window.history.state?.[historyKey]) {
      window.history.back()
      return
    }
    setSelection(null)
    sheet.current?.close()
    origin.current?.focus({ preventScroll: true })
  }

  async function showDetail(medal: Medal) {
    detailOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    detailRequest.current?.abort()
    const request = new AbortController()
    detailRequest.current = request
    setDetailPending(true)
    setDetailError('')
    try {
      const response = await fetch('/api/users/me/badges/' + encodeURIComponent(medal.id), {
        cache: 'no-store', signal: request.signal,
      })
      if (!response.ok) throw new Error('暂时无法打开这枚勋章，请稍后再试。')
      const data = await response.json() as { badge: BadgeView }
      if (detailRequest.current === request && !request.signal.aborted) setDetail(data.badge)
    } catch {
      if (!request.signal.aborted) setDetailError('暂时无法打开这枚勋章，请稍后再试。')
    } finally {
      if (detailRequest.current === request) {
        detailRequest.current = null
        setDetailPending(false)
      }
    }
  }

  function openFeatured(medal: Medal, trigger: HTMLElement) {
    open('year', trigger)
    direct.current = true
    void showDetail(medal)
  }

  function dismissDetail() {
    if (direct.current) close()
    else { clearDetail(); detailOrigin.current?.focus({ preventScroll: true }) }
  }

  function renderMedal(medal: Medal, key: string) {
    return <li key={key} className={styles.medal}>
      <button type="button" className={styles.medalButton} onClick={() => void showDetail(medal)}>
        <BadgeImage badge={medal} size="wall" grayscale={!medal.obtainedAt} />
        <span><strong>{medal.name}</strong><small>{medal.seriesName ?? '独立收藏'}{medal.limited ? ' · 限定' : ''}</small></span>
      </button>
      <div className={styles.medalMeta}>{formatDate(medal.obtainedAt)}{medal.ownershipRate ? <small>全站获得率 {medal.ownershipRate}</small> : null}</div>
    </li>
  }

  function featured(label: string, medal?: Medal, rarity = false) {
    return <button type="button" className={styles.featured} disabled={!medal} onClick={(event) => medal && openFeatured(medal, event.currentTarget)}>
      <BadgeImage badge={medal ?? { name: '', imageUrl: null, effectType: 'NONE' }} size={rarity ? 'detail' : 'wall'} />
      <span><small>{label}</small><strong>{medal?.name ?? '暂无收藏'}</strong>
        <small>{medal ? formatDate(medal.obtainedAt) : '获得勋章后显示'}{medal?.seriesName ? ' · ' + medal.seriesName : ''}</small>
        {rarity && medal?.ownershipRate ? <small>全站获得率 {medal.ownershipRate}</small> : null}
      </span>
    </button>
  }

  const title = selection === 'series' ? '已完成系列' : selection === 'limited' ? '限定收藏'
    : typeof selection === 'number' ? review.year + ' 年 ' + selection + ' 月获得' : review.year + ' 年收藏'
  const matching = (selection === 'limited' ? records.filter((row) => row.limited)
    : typeof selection === 'number' ? records.filter((row) => row.month === selection) : records).slice().reverse()
  const tiles: [string, number | string, Selection][] = [
    [isCurrent ? '今年获得' : '全年获得', review.total + ' 枚', 'year'],
    ['限定收藏', review.limitedCount + ' 枚', 'limited'],
    ['当前完成系列', review.currentCompletedSeries + ' 个', 'series'],
    ['最活跃月份', review.mostActiveMonth.count ? review.mostActiveMonth.month + ' 月' : '暂无', review.mostActiveMonth.month],
    [isCurrent ? '当月获得' : review.calendarMonth.month + ' 月获得', review.calendarMonth.count + ' 枚', review.calendarMonth.month],
  ]

  return <div className={styles.review}>
    <section className={styles.metrics} aria-label="收藏概览">
      {tiles.map(([name, count, target], index) => <button key={name} type="button" className={index === 0 ? styles.primaryMetric : styles.metric} onClick={(event) => open(target, event.currentTarget)}>
        <span>{name}</span><strong>{count}</strong><small>查看明细 <span aria-hidden="true">→</span></small>
      </button>)}
    </section>
    <section className={styles.section} aria-labelledby="badge-review-timeline">
      <div className={styles.heading}><h2 id="badge-review-timeline">收藏轨迹</h2><p>从第一枚到最近一枚</p></div>
      <div className={styles.highlights}>{featured('年度第一枚', records[0])}{featured('年度最近一枚', records.at(-1))}{featured('最稀有收藏', rarest, true)}</div>
    </section>
    <section className={styles.section} aria-labelledby="badge-review-trend">
      <div className={styles.heading}><h2 id="badge-review-trend">每月获得趋势</h2><p>点开月份，查看当月藏品</p></div>
      <div className={styles.chart}>
        {review.months.map(({ month, count }) => <button type="button" key={month} className={styles.month} data-peak={count > 0 && month === review.mostActiveMonth.month} aria-label={month + ' 月，' + count + ' 枚'} aria-pressed={selection === month} title={month + ' 月：' + count + ' 枚'} onClick={(event) => open(month, event.currentTarget)}>
          <span className={styles.chartCount}>{count}</span>
          <span className={styles.track}>{count ? <i style={{ height: (count / max * 100) + '%' }} /> : null}</span>
          <span className={styles.monthLabel}>{month}<span aria-hidden="true">月</span></span>
        </button>)}
      </div>
    </section>
    <dialog ref={sheet} className={styles.drawer} aria-labelledby="badge-review-drawer-title" onCancel={(event) => { event.preventDefault(); if (detail) dismissDetail(); else close() }} onClick={(event) => { if (event.currentTarget === event.target) close() }}>
      <section className={styles.drawerPanel}>
        <header className={styles.drawerHead}><div><h2 id="badge-review-drawer-title">{title}</h2><p>{selection === 'series' ? series.length + ' 个已完成系列' : matching.length + ' 枚收藏'}</p></div><button ref={closeButton} type="button" onClick={close} aria-label="关闭收藏明细">×</button></header>
        <div ref={body} className={styles.drawerBody}>
          {detailPending ? <p role="status">正在打开勋章详情…</p> : null}
          {detailError ? <p role="alert">{detailError}</p> : null}
          {selection === 'series' ? (series.length ? series.map((group) => <details key={group.id} className={styles.series}>
            <summary>{group.name}<small>{group.badges.length} 枚 · 已完成{group.completedAt ? ' · ' + formatDate(group.completedAt) : ''}</small></summary>
            <ul>{group.badges.map((medal) => renderMedal(medal, medal.id))}</ul>
          </details>) : <p className={styles.empty}>暂无已完成系列。</p>)
          : matching.length ? <><ul>{matching.slice(0, limit).map((medal) => renderMedal(medal, medal.recordId))}</ul>
            {matching.length > limit ? <button className={styles.more} type="button" onClick={() => setLimit((count) => count + 24)}>加载更多</button> : null}</>
          : <p className={styles.empty}>这个范围内暂无收藏。</p>}
        </div>
      </section>
    </dialog>
    <dialog ref={preview} className={styles.preview} aria-label="勋章详情" onCancel={(event) => { event.preventDefault(); dismissDetail() }}>
      {detail ? <BadgeDetailDialog key={detail.id} badge={detail} tierItems={[]} onClose={dismissDetail} canEquip={false} onEquip={() => undefined} onUnequip={() => undefined} busy={false}
        museumPreview={detail.status !== 'HIDDEN' && !detail.isGrayed && detail.imageUrl ? (current)=>current.status!=='HIDDEN'&&!current.isGrayed&&current.imageUrl?<BadgeMuseumPreview name={current.name} imageUrl={current.imageUrl} maskUrl={getMuseumFoilMask(current.imageUrl)} serialEdition={current.serialEdition} />:null : undefined} /> : null}
    </dialog>
  </div>
}