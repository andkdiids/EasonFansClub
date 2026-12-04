'use client'

import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PrescriptionArtwork } from './PrescriptionArtwork'
import { SavePrescriptionButton } from './SavePrescriptionButton'
import type { DailyPrescriptionHistoryRecord } from '@/lib/entertainment'
import type { DailyPrescriptionTheme } from '@/lib/daily-prescription-theme'

const SHELF_PAGE_SIZE = 6

type ShelfPagination = Readonly<{
  page: number
  pageSize: number
  total: number
  totalPages: number
  hasPrevious: boolean
  hasNext: boolean
}>

type ShelfResponse = Readonly<{
  ok?: boolean
  data?: { records: DailyPrescriptionHistoryRecord[]; pagination: ShelfPagination }
  error?: string
}>

type ShelfStatus = 'loading' | 'ready' | 'empty' | 'error'

function formatDate(dateKey: string) {
  return dateKey.replace(/^(\d{4})-(\d{2})-(\d{2})$/u, '$1.$2.$3')
}

export function PrescriptionShelf({ theme, refreshKey = 0, pendingDate }: Readonly<{ theme: DailyPrescriptionTheme; refreshKey?: number; pendingDate?: string }>) {
  const [records, setRecords] = useState<DailyPrescriptionHistoryRecord[]>([])
  const [pagination, setPagination] = useState<ShelfPagination | null>(null)
  const [status, setStatus] = useState<ShelfStatus>('loading')
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<DailyPrescriptionHistoryRecord | null>(null)
  const requestIdRef = useRef(0)

  const loadPage = useCallback(async (page: number) => {
    const requestId = ++requestIdRef.current
    if (page === 1) setStatus('loading')
    else setLoadingMore(true)
    try {
      const response = await fetch(`/api/entertainment/daily-draw/history?page=${page}&limit=${SHELF_PAGE_SIZE}`, { cache: 'no-store' })
      const payload = await response.json() as ShelfResponse
      if (requestId !== requestIdRef.current) return
      if (!response.ok || !payload.ok || !payload.data) throw new Error(payload.error || '读取失败')
      const incoming = payload.data.records
      setRecords((previous) => (page === 1 ? incoming : [...previous, ...incoming]))
      setPagination(payload.data.pagination)
      setStatus((page === 1 ? incoming.length : 1) ? 'ready' : 'empty')
    } catch {
      if (requestId !== requestIdRef.current) return
      if (page === 1) {
        setStatus('error')
        setRecords([])
        setPagination(null)
      }
    } finally {
      if (requestId === requestIdRef.current) setLoadingMore(false)
    }
  }, [])

  // 只在进入页面（或今日处方刚领取）时读取；切换款式复用同一批结构化数据重新渲染，不重复请求、不重新生成处方。
  useEffect(() => {
    void loadPage(1)
    return () => { requestIdRef.current += 1 }
  }, [loadPage, refreshKey])

  useEffect(() => {
    if (!selected) return undefined
    const previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.body.style.overflow = previousBodyOverflow
    }
  }, [selected])

  const detailPortal = selected && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="prescription-shelf-backdrop"
        role="presentation"
        data-prescription-shelf-detail="true"
        onClick={(event) => { if (event.target === event.currentTarget) setSelected(null) }}
      >
        <section className="prescription-shelf-dialog" role="dialog" aria-modal="true" aria-labelledby="prescription-shelf-detail-title">
          <header className="prescription-shelf-dialog-header">
            <div>
              <h2 id="prescription-shelf-detail-title">{formatDate(selected.dateKey)} 的处方</h2>
              <p>{selected.lyric ? `《${selected.lyric.songTitle}》` : '当日处方'} · {selected.rewarded ? `+${selected.points} 挂号费` : '未获得奖励'}</p>
            </div>
            <button type="button" className="prescription-shelf-close" onClick={() => setSelected(null)} aria-label="关闭历史处方">×</button>
          </header>
          <div className="prescription-shelf-detail-artwork">
            <PrescriptionArtwork data={selected} theme={theme} />
          </div>
          <footer className="prescription-shelf-dialog-footer">
            <small>处方编号 {selected.prescriptionCode} · 开具时间 {selected.issuedAtBeijing}</small>
            <div className="prescription-shelf-dialog-actions">
              <button type="button" className="prescription-shelf-action" onClick={() => setSelected(null)}>返回处方架</button>
              <SavePrescriptionButton data={selected} theme={theme} label="保存这张处方" />
            </div>
          </footer>
        </section>
      </div>,
      document.body,
    )
    : null

  return (
    <aside className="prescription-shelf" data-prescription-shelf="true" aria-label="处方架">
      <header className="prescription-shelf-header">
        <div>
          <h2>处方架</h2>
          <p>{pagination?.total ? `已领取 ${pagination.total} 张历史处方` : '按日期倒序，展示最近领取的处方'}</p>
        </div>
        <span className="prescription-shelf-count" aria-hidden="true">{records.length}</span>
      </header>

      {status === 'loading' ? (
        <div className="prescription-shelf-skeleton" aria-live="polite">
          {Array.from({ length: 4 }).map((_, index) => <span key={index} />)}
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="prescription-shelf-empty">
          <p>处方架暂时无法加载</p>
          <button type="button" className="prescription-shelf-action" onClick={() => void loadPage(1)}>重新加载</button>
        </div>
      ) : null}

      {status === 'empty' ? (
        <div className="prescription-shelf-empty" data-prescription-shelf-empty="true">
          <p>处方架还是空的</p>
          <small>领取今日处方后，它会出现在这里。</small>
        </div>
      ) : null}

      {status === 'ready' ? (
        <>
          <div className="prescription-shelf-grid">
            {records.filter((record) => record.dateKey !== pendingDate).map((record) => (
              <button
                key={record.id}
                type="button"
                className="prescription-shelf-item"
                data-prescription-shelf-item={record.dateKey}
                onClick={() => setSelected(record)}
                aria-label={`查看 ${formatDate(record.dateKey)} 的处方`}
              >
                <span className="prescription-shelf-thumb">
                  <PrescriptionArtwork data={record} theme={theme} scale={0.42} />
                </span>
                <span className="prescription-shelf-meta">
                  <time dateTime={record.dateKey}>{formatDate(record.dateKey)}</time>
                  <em>{record.lyric?.songTitle || '当日处方'}</em>
                </span>
              </button>
            ))}
          </div>
          {pagination?.hasNext ? (
            <button
              type="button"
              className="prescription-shelf-more"
              data-prescription-shelf-more="true"
              onClick={() => void loadPage((pagination?.page || 1) + 1)}
              disabled={loadingMore}
            >
              {loadingMore ? '正在加载…' : '加载更多'}
            </button>
          ) : (
            <p className="prescription-shelf-end">已经到底啦</p>
          )}
        </>
      ) : null}

      {detailPortal}
    </aside>
  )
}
