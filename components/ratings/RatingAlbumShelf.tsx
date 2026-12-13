'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { MusicCover } from '@/components/music/MusicCover'
import { formatAverageScore } from '@/lib/rating-types'
import type { AlbumRatingDetail } from '@/lib/rating-service'
import styles from './RatingAlbumShelf.module.css'

export type ShelfAlbum = {
  id: string
  title: string
  coverUrl: string | null
  fallbackCoverUrl?: string | null
  rank?: number
  score?: number
  subtitle?: string
}

const STEP = 54
const SHELF_CLOSE_MS = 500
const shelfMemory = new Map<string, number>()
const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))

type Drag = { id: number; x: number; y: number; dx: number; last: number; time: number; speed: number; width: number; mode?: 'x' | 'y' }

export function RatingAlbumShelf({ albums, label = '专辑唱片架', initialOpen = false, onDismiss, positionKey }: Readonly<{
  albums: ShelfAlbum[]
  label?: string
  initialOpen?: boolean
  positionKey?: string
  onDismiss?: () => void
}>) {
  const [focused, setFocused] = useState(0)
  const [extracted, setExtracted] = useState<string | null>(initialOpen ? albums[0]?.id || null : null)
  const [opened, setOpened] = useState(false)
  const [leavingId, setLeavingId] = useState<string | null>(null)
  const closingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [detail, setDetail] = useState<AlbumRatingDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const shelf = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const start = useRef<Drag | null>(null)
  const blockClick = useRef(false)
  const wheelTime = useRef(0)
  const cache = useRef(new Map<string, AlbumRatingDetail>())
  const activeIndex = clamp(focused, Math.max(0, albums.length - 1))
  const active = albums[activeIndex]
  const albumId = opened && active && extracted === active.id ? active.id : null

  useEffect(() => {
    if (!albumId || cache.current.has(albumId)) return
    const abort = new AbortController()
    fetch('/api/ratings/albums/' + encodeURIComponent(albumId), { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('album')
        const result = await response.json() as AlbumRatingDetail
        if (result.album.id !== albumId) throw new Error('album')
        if (abort.signal.aborted) return
        if (cache.current.size >= 8) {
          const oldest = cache.current.keys().next().value
          if (oldest) cache.current.delete(oldest)
        }
        cache.current.set(albumId, result)
        setDetail(result)
      })
      .catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [albumId, attempt])
  useEffect(() => {
    if (!positionKey) return
    setFocused(shelfMemory.get(positionKey) || 0)
  }, [positionKey])
  useEffect(() => {
    if (!initialOpen) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setOpened(true))
    })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
  }, [initialOpen])
  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    if (closingTimer.current) clearTimeout(closingTimer.current)
  }, [])

  function clearClosing() {
    if (closingTimer.current) clearTimeout(closingTimer.current)
    closingTimer.current = null
    setLeavingId(null)
  }

  function closeCase(returnToShelf = true) {
    clearClosing()
    setOpened(false)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!opened || reduced) {
      if (returnToShelf) setExtracted(null)
      onDismiss?.()
      return
    }
    setLeavingId(extracted)
    closingTimer.current = setTimeout(() => {
      closingTimer.current = null
      setLeavingId(null)
      if (returnToShelf) setExtracted(null)
      onDismiss?.()
    }, SHELF_CLOSE_MS)
  }

  function resetDrag() {
    cancelAnimationFrame(frame.current)
    if (shelf.current) {
      shelf.current.dataset.dragging = 'false'
      shelf.current.style.setProperty('--slide', '0px')
      shelf.current.style.setProperty('--turn', '0deg')
    }
  }

  function choose(index: number, extract: boolean) {
    const next = clamp(index, albums.length - 1)
    clearClosing()
    if (positionKey) {
      if (shelfMemory.size >= 24 && !shelfMemory.has(positionKey)) {
        const first = shelfMemory.keys().next().value
        if (first) shelfMemory.delete(first)
      }
      shelfMemory.set(positionKey, next)
    }
    setOpened(false)
    setFailed(false)
    setFocused(next)
    setExtracted(extract ? albums[next]?.id || null : null)
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || opened || start.current) return
    blockClick.current = false
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, last: event.clientX, speed: 0, time: event.timeStamp, width: event.currentTarget.clientWidth }
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = start.current
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.mode) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return
      drag.mode = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y'
      if (drag.mode === 'x') event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (drag.mode !== 'x') return
    blockClick.current = true
    drag.speed = (event.clientX - drag.last) / Math.max(8, event.timeStamp - drag.time)
    drag.time = event.timeStamp
    drag.last = event.clientX
    drag.dx = dx
    const edge = dx > 0 ? activeIndex === 0 : activeIndex === albums.length - 1
    const distance = Math.sign(dx) * Math.min(Math.abs(dx) * (edge ? .24 : 1), drag.width * .65)
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      if (shelf.current) {
        shelf.current.dataset.dragging = 'true'
        shelf.current.style.setProperty('--slide', distance + 'px')
        shelf.current.style.setProperty('--turn', Math.max(-19, Math.min(19, distance / 8)) + 'deg')
      }
    })
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const drag = start.current
    if (!drag || drag.id !== event.pointerId) return
    start.current = null
    if (drag.mode !== 'x') return
    resetDrag()
    if (!commit) return
    const speed = event.timeStamp - drag.time < 95 ? drag.speed : 0
    if (Math.abs(drag.dx) >= Math.min(47, drag.width * .14) || (Math.abs(drag.dx) > 14 && Math.abs(speed) > .45)) {
      const distance = Math.min(3, Math.max(1, Math.round(Math.abs(drag.dx) / (STEP * 1.8))))
      choose(activeIndex - Math.sign(drag.dx) * distance, false)
    }
  }

  if (!active) return null
  const bookletId = albumId || leavingId
  const shownDetail = detail?.album.id === bookletId ? detail : bookletId ? cache.current.get(bookletId) : null

  return <section aria-label={label} className={styles.shelf} data-rating-interactive onKeyDown={(event) => {
    if (event.key === 'Escape' && (extracted || opened)) {
      event.stopPropagation()
      event.preventDefault()
      closeCase()
    }
  }}>
    <div ref={shelf} className={styles.stage} data-dragging="false"
      onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={(event) => pointerEnd(event, true)} onPointerCancel={(event) => pointerEnd(event, false)}
      onLostPointerCapture={(event) => { if (event.target === event.currentTarget) pointerEnd(event, false) }}
      onPointerLeave={() => { if (start.current?.mode !== 'x') start.current = null }}
      onWheel={(event) => {
        if (opened || Math.abs(event.deltaX) < Math.abs(event.deltaY) || Math.abs(event.deltaX) < 6) return
        if (event.timeStamp - wheelTime.current < 160) return
        wheelTime.current = event.timeStamp
        choose(activeIndex + Math.sign(event.deltaX), false)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const next = clamp(activeIndex + (event.key === 'ArrowRight' ? 1 : -1), albums.length - 1)
        choose(next, false)
        requestAnimationFrame(() => shelf.current?.querySelector<HTMLButtonElement>('[data-slot="' + next + '"]')?.focus({ preventScroll: true }))
      }}>
      {albums.slice(Math.max(0, activeIndex - 4), activeIndex + 5).map((item, offset) => {
        const index = Math.max(0, activeIndex - 4) + offset
        const slot = index - activeIndex
        const selected = item.id === extracted
        return <button key={item.id} type="button" data-slot={index} data-front={slot === 0} data-extracted={selected} data-open={selected && opened}
          className={styles.case} style={{ '--offset': slot * STEP + 'px', '--angle': slot === 0 ? '0deg' : Math.sign(slot) * -57 + 'deg', '--depth': slot === 0 ? '25px' : -Math.abs(slot) * 26 + 'px', zIndex: 20 - Math.abs(slot) } as CSSProperties}
          aria-label={(item.rank ? '第' + item.rank + '名，' : '') + item.title + (selected ? '，打开唱片盒' : '，抽出唱片')} aria-pressed={selected}
          onClick={(event) => {
            if (blockClick.current && event.detail !== 0) { blockClick.current = false; return }
            if (selected && slot === 0) {
              setFailed(false)
              if (opened) closeCase(false)
              else { clearClosing(); setOpened(true) }
            } else choose(index, true)
          }}>
          <span className={styles.disc} aria-hidden="true" />
          <span className={styles.lid}>
            <MusicCover src={item.coverUrl} fallbackSrc={item.fallbackCoverUrl} alt="" sizes="(max-width: 560px) 120px, 180px" className={styles.cover} />
            <span className={styles.spine} aria-hidden="true">{item.title}</span>
          </span>
        </button>
      })}
    </div>
    <div className={styles.caption}>
      <button type="button" aria-label="上一张唱片" disabled={activeIndex === 0} onClick={() => choose(activeIndex - 1, false)}>‹</button>
      <div aria-live="polite"><strong>{active.rank ? '#' + active.rank + ' · ' : ''}{active.title}</strong><p>{[active.subtitle, active.score === undefined ? '' : formatAverageScore(active.score) + ' 分'].filter(Boolean).join(' · ')}</p></div>
      <button type="button" aria-label="下一张唱片" disabled={activeIndex === albums.length - 1} onClick={() => choose(activeIndex + 1, false)}>›</button>
    </div>
    {bookletId ? <div className={styles.booklet} data-closing={Boolean(leavingId)} data-rating-interactive inert={Boolean(leavingId)}>
      <header><strong>{shownDetail?.album.name || active.title} · 曲目册</strong><button type="button" aria-label="合上唱片盒" onClick={() => closeCase()}>×</button></header>
      {shownDetail ? <>
        <p>{shownDetail.album.artist} · {shownDetail.album.releaseYear} · {shownDetail.album.languageLabel}</p>
        {shownDetail.album.songs.length ? <ol>{shownDetail.album.songs.map((song) => <li key={song.id}>
          <Link prefetch={false} href={'/ratings/songs/' + encodeURIComponent(song.id)}><span>{String(song.trackNumber).padStart(2, '0')} · {song.title}</span><strong>{formatAverageScore(song.averageScore)}</strong></Link>
        </li>)}</ol> : <p>这张专辑暂未收录曲目。</p>}
      </> : failed ? <p role="status">曲目加载失败。 <button type="button" onClick={() => { setFailed(false); setAttempt(attempt + 1) }}>重试</button></p> : <p role="status">正在打开曲目册…</p>}
      <Link prefetch={false} href={'/ratings/albums/' + encodeURIComponent(bookletId)}>查看专辑评分与评价 ›</Link>
    </div> : <div className={styles.shelfGuide}>
      <p>{label}</p><strong>{active.title}</strong><p>拖动唱片架找专辑，点击抽出，再点击展开曲目。</p>
    </div>}
  </section>
}
