'use client'

import { AccountMediaImage, AccountMediaVideo, AccountMediaLink } from '@/components/WebAccountMedia'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ImageViewer } from '@/components/ImageViewer'
import {
  parseReviewSourceType,
  reviewSourceDefinitions,
  reviewSourceLabel,
  type ReviewDecision,
  type ReviewItem,
  type ReviewSourceType,
  type ReviewStatus,
} from '@/lib/review-center'
import { formatScheduledPostTime, getPostPublicationLabel } from '@/lib/post-scheduling'

const REVIEW_PAGE_SIZE = 40
type ReviewResponse = {
  items?: ReviewItem[]
  page?: number
  pageSize?: number
  total?: number
  hasMore?: boolean
  types?: ReviewTypeCount[]
  counts?: ReviewCount
  targetFound?: boolean
  targetStatus?: ReviewStatus
  targetSourceId?: string
  message?: string
}

type ReviewCount = { total: number; pending: number; approved: number; rejected: number }
type ReviewTypeCount = ReviewCount & { type: ReviewSourceType; label: string }

const statusLabels: Record<ReviewStatus, string> = { PENDING: '待审核', APPROVED: '已通过', REJECTED: '未通过' }

function queryType(type: ReviewSourceType | 'ALL') {
  if (type === 'ALL') return 'ALL'
  return reviewSourceDefinitions.find((item) => item.type === type)?.queryValues[0] || type.toLowerCase()
}

async function fetchReviewPage(type: ReviewSourceType | 'ALL', status: ReviewStatus, keyword: string, page: number, targetId = '') {
  const params = new URLSearchParams({ type: queryType(type), status, page: String(page) })
  if (keyword.trim()) params.set('keyword', keyword.trim())
  if (targetId.trim()) params.set('targetId', targetId.trim())
  const response = await fetch(`/api/admin/review?${params.toString()}`, { cache: 'no-store' })
  const data = await response.json().catch(() => null) as ReviewResponse | null
  if (!response.ok) throw new Error(data?.message || '审核列表加载失败')
  return data || {}
}

function statusLabel(status: ReviewItem['status']) {
  return statusLabels[status]
}

function formatDate(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function reviewCountAfterDecision<T extends ReviewCount>(count: T, item: ReviewItem, decision: ReviewDecision): T {
  const from = item.status.toLowerCase() as 'pending' | 'approved' | 'rejected'
  const to = decision === 'APPROVE' ? 'approved' : 'rejected'
  if (from === to || (item.status !== 'PENDING' && item.status !== 'APPROVED')) return count
  return {
    ...count,
    [from]: Math.max(0, count[from] - 1),
    [to]: count[to] + 1,
  } as T
}

function reviewCountAfterDelete<T extends ReviewCount>(count: T, item: ReviewItem): T {
  const statusKey = item.status.toLowerCase() as 'pending' | 'approved' | 'rejected'
  return { ...count, total: Math.max(0, count.total - 1), [statusKey]: Math.max(0, count[statusKey] - 1) } as T
}

export function ReviewCenter({ initialType, initialStatus = 'PENDING', initialTargetId = '' }: Readonly<{ initialType: string; initialStatus?: ReviewStatus; initialTargetId?: string }>) {
  const router = useRouter()
  const pathname = usePathname()
  const parsedInitialType = parseReviewSourceType(initialType)
  const [type, setType] = useState<ReviewSourceType | 'ALL'>(parsedInitialType)
  const [status, setStatus] = useState<ReviewStatus>(initialStatus)
  const [keyword, setKeyword] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [focusTargetId, setFocusTargetId] = useState(initialTargetId.trim())
  const [items, setItems] = useState<ReviewItem[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [types, setTypes] = useState<ReviewResponse['types']>([])
  const [counts, setCounts] = useState<ReviewResponse['counts']>({ total: 0, pending: 0, approved: 0, rejected: 0 })
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejectTarget, setRejectTarget] = useState<ReviewItem | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [targetMessage, setTargetMessage] = useState('')
  const [postBoardById, setPostBoardById] = useState<Record<string, string>>({})
  const focusTargetIdRef = useRef(initialTargetId.trim())
  const loadRequestRef = useRef(0)
  const replaceStatusInUrl = useCallback((nextStatus: ReviewStatus) => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (nextStatus === 'PENDING') params.delete('status')
    else params.set('status', nextStatus.toLowerCase())
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [pathname, router])

  const load = useCallback(async (nextType = type, nextStatus = status, nextKeyword = keyword, nextTargetId = focusTargetIdRef.current) => {
    const requestId = ++loadRequestRef.current
    setLoading(true)
    setError('')
    try {
      const data = await fetchReviewPage(nextType, nextStatus, nextKeyword, 1, nextTargetId)
      if (requestId !== loadRequestRef.current) return
      let loadedItems = Array.isArray(data.items) ? data.items : []
      let loadedHasMore = Boolean(data.hasMore)

      // A target is a navigation hint, not a filter. If it is outside the
      // first page, keep requesting normal pages until the target is present;
      // every fetched page remains in the queue so the target never becomes a
      // one-card view.
      const resolvedTargetId = data.targetSourceId || nextTargetId.trim()
      if (nextTargetId.trim() && data.targetFound && data.targetStatus === nextStatus && !loadedItems.some((item) => item.sourceId === resolvedTargetId)) {
        let nextPage = 2
        while (loadedHasMore && !loadedItems.some((item) => item.sourceId === resolvedTargetId)) {
          const pageData = await fetchReviewPage(nextType, nextStatus, nextKeyword, nextPage)
          if (requestId !== loadRequestRef.current) return
          loadedItems = [...loadedItems, ...(Array.isArray(pageData.items) ? pageData.items : [])]
          loadedHasMore = Boolean(pageData.hasMore)
          nextPage += 1
        }
      }

      setItems(loadedItems)
      if (resolvedTargetId !== nextTargetId.trim()) {
        focusTargetIdRef.current = resolvedTargetId
        setFocusTargetId(resolvedTargetId)
      }
      setHasMore(loadedHasMore)
      setTypes(Array.isArray(data?.types) ? data.types : [])
      setCounts(data?.counts || { total: 0, pending: 0, approved: 0, rejected: 0 })
      setTargetMessage(nextTargetId.trim() ? (data?.targetFound ? '已定位通知对应的审核内容。' : '通知对应的审核内容已不存在或暂时无法定位。') : '')
      if (nextTargetId.trim() && data?.targetStatus && data.targetStatus !== nextStatus) {
        setStatus(data.targetStatus)
        replaceStatusInUrl(data.targetStatus)
      }
    } catch (caught) {
      if (requestId !== loadRequestRef.current) return
      setError(caught instanceof Error ? caught.message : '审核列表加载失败，请稍后重试')
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false)
    }
  }, [keyword, replaceStatusInUrl, status, type])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('status')?.trim().toLowerCase() !== 'all') return
    params.delete('status')
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [pathname, router])

  useEffect(() => {
    if (!focusTargetId || loading) return
    const frame = window.requestAnimationFrame(() => {
      document.querySelector(`[data-review-target="${CSS.escape(focusTargetId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focusTargetId, items, loading])

  function clearTargetFocus() {
    focusTargetIdRef.current = ''
    setFocusTargetId('')
    setTargetMessage('')
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      let changed = false
      for (const key of ['targetId', 'sourceId', 'reviewId', 'focus']) {
        if (!params.has(key)) continue
        params.delete(key)
        changed = true
      }
      if (changed) {
        const query = params.toString()
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
      }
    }
  }

  function changeStatus(nextStatus: ReviewStatus) {
    focusTargetIdRef.current = ''
    setFocusTargetId('')
    setTargetMessage('')
    setStatus(nextStatus)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      for (const key of ['targetId', 'sourceId', 'reviewId', 'focus']) params.delete(key)
      if (nextStatus === 'PENDING') params.delete('status')
      else params.set('status', nextStatus.toLowerCase())
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    }
  }

  function resolveSuccessfulReview(item: ReviewItem, decision: ReviewDecision) {
    loadRequestRef.current += 1
    setLoading(false)
    const key = `${item.sourceType}:${item.sourceId}`
    setItems((current) => current.filter((entry) => `${entry.sourceType}:${entry.sourceId}` !== key))
    setCounts((current) => current ? reviewCountAfterDecision(current, item, decision) : current)
    setTypes((current) => current?.map((entry) => entry.type === item.sourceType ? reviewCountAfterDecision(entry, item, decision) : entry) || current)
    if (focusTargetIdRef.current === item.sourceId) clearTargetFocus()
  }

  function resolveSuccessfulDelete(item: ReviewItem) {
    loadRequestRef.current += 1
    setLoading(false)
    const key = `${item.sourceType}:${item.sourceId}`
    setItems((current) => current.filter((entry) => `${entry.sourceType}:${entry.sourceId}` !== key))
    setCounts((current) => current ? reviewCountAfterDelete(current, item) : current)
    setTypes((current) => current?.map((entry) => entry.type === item.sourceType ? reviewCountAfterDelete(entry, item) : entry) || current)
    if (focusTargetIdRef.current === item.sourceId) clearTargetFocus()
  }

  async function decide(item: ReviewItem, decision: ReviewDecision, reason = '') {
    const published = decision === 'APPROVE' ? item.frameReview?.published : null
    if (published && !window.confirm('该项目已有公开作品「' + published.name + '」。确认这是同一件作品的新版本并替换？如果是另一件作品，请取消，并请作者用新建头像框重新投稿。替换默认不沿用旧特效。')) return
    const replacement = published ? { expectedActiveSubmissionId: published.id, preserveEffects: window.confirm('是否明确沿用这件作品的旧特效？取消将只发布新稿，不沿用旧特效。') } : undefined
    setBusyId(`${item.sourceType}:${item.sourceId}`)
    setError('')
    setMessage('')
    try {
      const selectedPostBoardId = item.postDetails ? postBoardById[item.sourceId] || item.postDetails.boardId : null
      const boardChanged = decision === 'APPROVE' && item.postDetails && selectedPostBoardId !== item.postDetails.boardId
      const response = await fetch('/api/admin/review', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          ...(item.frameReview ? { frameReview: true, ...(replacement ? { replacement } : {}) } : {}),
          decision,
          rejectReason: reason,
          ...(boardChanged && selectedPostBoardId ? { boardId: selectedPostBoardId } : {}),
        }),
      })
      const data = await response.json().catch(() => null) as { message?: string; code?: string } | null
      if (!response.ok) {
        // A 409 is a committed state change by another administrator. Reload
        // immediately so the card shows the final server state, never an
        // optimistic APPROVED value.
        if (data?.code === 'REVIEW_CONFLICT_REJECT_WINS') {
          setStatus('REJECTED')
          await load(type, 'REJECTED', keyword)
        } else {
          await load()
        }
        setError(data?.message || '审核操作失败，请刷新后重试')
        return
      }
      resolveSuccessfulReview(item, decision)
      setMessage(decision === 'APPROVE' ? (item.frameReview ? '头像框审核完成，商品状态已更新。' : '已通过，已从当前审核列表移除。') : '已拒绝，已从当前审核列表移除。')
    } catch {
      setError('网络错误，请刷新后重试')
    } finally {
      setBusyId(null)
    }
  }

  async function loadMore() {
    if (loading || !hasMore) return
    const requestId = ++loadRequestRef.current
    setLoading(true)
    setError('')
    try {
      const nextPage = Math.floor(items.length / REVIEW_PAGE_SIZE) + 1
      const data = await fetchReviewPage(type, status, keyword, nextPage)
      if (requestId !== loadRequestRef.current) return
      setItems((current) => [...current, ...(Array.isArray(data?.items) ? data.items : [])])
      setHasMore(Boolean(data?.hasMore))
    } catch (caught) {
      if (requestId !== loadRequestRef.current) return
      setError(caught instanceof Error ? caught.message : '更多审核列表加载失败，请稍后重试')
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false)
    }
  }

  async function remove(item: ReviewItem) {
    if (!window.confirm(`确定删除「${item.title}」吗？删除后无法恢复。`)) return
    setBusyId(`${item.sourceType}:${item.sourceId}`)
    setError('')
    setMessage('')
    try {
      const params = new URLSearchParams({ sourceType: queryType(item.sourceType), sourceId: item.sourceId })
      const response = await fetch(`/api/admin/review?${params.toString()}`, { method: 'DELETE' })
      const data = await response.json().catch(() => null) as { message?: string } | null
      if (!response.ok) throw new Error(data?.message || '删除失败，请刷新后重试')
      resolveSuccessfulDelete(item)
      setMessage('已删除，已从当前审核列表移除。')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '删除失败，请刷新后重试')
    } finally {
      setBusyId(null)
    }
  }

  function openReject(item: ReviewItem) {
    setRejectTarget(item)
    setRejectReason(item.rejectReason || '')
    setError('')
  }

  const typeTabs = useMemo(() => types || [], [types])
  const busy = Boolean(busyId)

  return <main className="admin-mobile-page mx-auto max-w-7xl space-y-5 px-4 py-7 sm:px-5 sm:py-9">
    <section className="border border-sky-100 bg-white/95 p-5 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-brand-700">Unified moderation</p>
          <h1 className="mt-2 text-3xl font-black text-brand-950 sm:text-4xl">审核中心</h1>
          <p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600">统一查看帖子、沙龙、创作平台和其他投稿；每次操作都等待服务端确认后刷新最终状态。</p>
        </div>
        <div className="grid min-w-[180px] grid-cols-2 gap-2 text-center sm:min-w-[260px]">
          <div className="border border-amber-100 bg-amber-50 p-3"><strong className="block text-2xl font-black text-amber-800">{counts?.pending || 0}</strong><span className="text-xs font-black text-amber-700">{type === 'ALL' ? '全部待审核' : '当前类型待审核'}</span></div>
          <div className="border border-sky-100 bg-sky-50 p-3"><strong className="block text-2xl font-black text-brand-800">{counts?.total || 0}</strong><span className="text-xs font-black text-brand-700">当前类型总数</span></div>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-2" role="tablist" aria-label="审核类型">
        <button type="button" role="tab" aria-selected={type === 'ALL'} onClick={() => { clearTargetFocus(); setType('ALL') }} className={`rounded-full px-4 py-2 text-sm font-black ${type === 'ALL' ? 'bg-brand-950 text-white' : 'bg-sky-50 text-brand-700'}`}>全部 <span className="ml-1 text-xs opacity-70">{counts?.total || 0}</span></button>
        {typeTabs.map((tab) => <button type="button" role="tab" key={tab.type} aria-selected={type === tab.type} onClick={() => { clearTargetFocus(); setType(tab.type) }} className={`rounded-full px-4 py-2 text-sm font-black ${type === tab.type ? 'bg-brand-950 text-white' : 'bg-sky-50 text-brand-700'}`}>{tab.label} <span className="ml-1 text-xs opacity-70">{tab.pending}</span></button>)}
      </div>

      <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="审核状态">
        {(['PENDING', 'APPROVED', 'REJECTED'] as ReviewStatus[]).map((value) => <button type="button" role="tab" key={value} aria-selected={status === value} onClick={() => changeStatus(value)} className={`rounded-full px-3 py-1.5 text-xs font-black ${status === value ? 'bg-sky-200 text-brand-950' : 'bg-slate-50 text-slate-600'}`}>{statusLabels[value]}{value === 'PENDING' ? ` ${counts?.pending || 0}` : ''}</button>)}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { clearTargetFocus(); setKeyword(searchInput.trim()) } }} placeholder="搜索标题 / 作者 / UID / 内容摘要" className="min-h-10 min-w-[220px] flex-1 border border-sky-100 bg-white px-3 text-sm font-bold text-brand-950 outline-none focus:border-brand-500" />
        <button type="button" onClick={() => { clearTargetFocus(); setKeyword(searchInput.trim()) }} disabled={loading} className="min-h-10 bg-brand-950 px-4 text-sm font-black text-white disabled:opacity-50">搜索</button>
        {keyword ? <button type="button" onClick={() => { clearTargetFocus(); setSearchInput(''); setKeyword('') }} className="min-h-10 bg-sky-50 px-4 text-sm font-black text-brand-700">清除</button> : null}
      </div>
    </section>

    {message ? <p role="status" className="border border-emerald-200 bg-emerald-50 p-3 text-sm font-black text-emerald-800">{message}</p> : null}
    {error ? <p role="alert" className="border border-red-200 bg-red-50 p-3 text-sm font-black text-red-800">{error}</p> : null}
    {targetMessage ? <p role="status" className="border border-sky-200 bg-sky-50 p-3 text-sm font-black text-brand-800">{targetMessage}</p> : null}

    <section aria-busy={loading || busy} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-black text-brand-950">{type === 'ALL' ? '全部审核事项' : `${reviewSourceLabel(type)}审核`}</h2><span className="text-sm font-black text-slate-500">{loading ? '加载中…' : `${items.length} 条`}</span></div>
      {items.map((item) => <ReviewCard
        key={`${item.sourceType}:${item.sourceId}`}
        item={item}
        focused={Boolean(focusTargetId && item.sourceId === focusTargetId)}
        busy={busyId === `${item.sourceType}:${item.sourceId}`}
        selectedBoardId={item.postDetails ? postBoardById[item.sourceId] || item.postDetails.boardId : null}
        onBoardChange={item.postDetails ? (boardId) => setPostBoardById((current) => ({ ...current, [item.sourceId]: boardId })) : undefined}
        onApprove={() => void decide(item, 'APPROVE')}
        onReject={() => openReject(item)}
        onDelete={() => void remove(item)}
      />)}
      {hasMore ? <button type="button" onClick={() => void loadMore()} disabled={loading || busy} className="mx-auto block min-h-10 border border-sky-200 bg-white px-5 text-sm font-black text-brand-700 disabled:opacity-50">{loading ? '加载中…' : '加载更多'}</button> : null}
      {!loading && !items.length ? <div className="border border-dashed border-sky-200 bg-white/80 p-10 text-center text-sm font-bold text-slate-500">当前筛选下暂无审核事项。</div> : null}
    </section>

    {rejectTarget ? <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRejectTarget(null) }}><section role="dialog" aria-modal="true" aria-labelledby="review-reject-title" className="w-full max-w-lg border border-red-100 bg-white p-5 shadow-2xl sm:p-7"><h2 id="review-reject-title" className="text-xl font-black text-brand-950">拒绝「{rejectTarget.title}」</h2><p className="mt-2 text-sm font-bold text-slate-500">拒绝原因会保存到对应业务模块，并展示给作者。</p><textarea value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} maxLength={rejectTarget.frameReview ? 1000 : 2000} rows={5} className="mt-4 w-full border border-slate-200 p-3 text-sm font-bold outline-none focus:border-red-400" placeholder="请输入拒绝原因" /><div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setRejectTarget(null)} className="min-h-10 bg-slate-100 px-4 text-sm font-black text-slate-600">取消</button><button type="button" disabled={!rejectReason.trim() || busy} onClick={() => { const target = rejectTarget; setRejectTarget(null); void decide(target, 'REJECT', rejectReason.trim()) }} className="min-h-10 bg-red-700 px-4 text-sm font-black text-white disabled:opacity-50">确认拒绝</button></div></section></div> : null}
  </main>
}

function FrameReviewImage({ src, alt }: Readonly<{ src: string; alt: string }>) {
  const [failed, setFailed] = useState(false)
  return <div className="space-y-1">
    <div className="flex size-24 items-center justify-center border border-sky-100 bg-slate-100">
      {failed ? <span role="status" className="p-1 text-center text-xs text-red-800">素材加载失败</span> : (
        // Private, same-origin preview. The browser must send the reviewer session.
        <AccountMediaImage src={src} alt={alt} loading="lazy" className="size-full object-contain" onError={() => setFailed(true)} />
      )}
    </div>
    <AccountMediaLink href={src} target="_blank" rel="noopener noreferrer" aria-label={alt + '：查看原图'} className="text-xs font-bold text-brand-700 underline">查看原图</AccountMediaLink>
  </div>
}

function FrameReviewImages({ media }: Readonly<{ media: NonNullable<ReviewItem['media']> }>) {
  return <div className="flex flex-wrap gap-2 lg:flex-col" aria-label="头像框投稿素材">
    {media.length ? media.map(({ id, src, alt }) => <FrameReviewImage key={id} src={src} alt={alt} />)
      : <p role="status" className="text-xs font-bold text-red-800">投稿没有可用的预览素材</p>}
  </div>
}

function ReviewCard({ item, busy, focused, selectedBoardId, onBoardChange, onApprove, onReject, onDelete }: Readonly<{
  item: ReviewItem
  busy: boolean
  focused: boolean
  selectedBoardId: string | null
  onBoardChange?: (boardId: string) => void
  onApprove: () => void
  onReject: () => void
  onDelete: () => void
}>) {
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null)
  const playingVideo = item.media?.find((media) => media.id === playingVideoId)
  const mediaItems = (item.media || []).filter((media) => Boolean(media.src.trim()))
  if (!mediaItems.length && item.cover?.trim()) {
    mediaItems.push({ id: `${item.sourceType}:${item.sourceId}:cover`, src: item.cover.trim(), alt: `${item.title}图片` })
  }
  const galleryItems = mediaItems.map((media) => ({ ...media, videoUrl: media.livePhoto?.videoUrl ?? null }))
  const primaryMedia = mediaItems[0]
  const showMediaColumn = Boolean(primaryMedia) || item.sourceType !== 'POST'
  const boardSelection = selectedBoardId || item.postDetails?.boardId || ''
  const boardChanged = Boolean(item.postDetails && boardSelection !== item.postDetails.boardId)
  return <article data-review-source={item.sourceType} data-review-target={item.sourceId} className={`grid gap-4 border border-sky-100 bg-white/95 p-4 shadow-sm sm:p-5 ${showMediaColumn ? 'lg:grid-cols-[96px_minmax(0,1fr)_auto]' : 'lg:grid-cols-[minmax(0,1fr)_auto]'} lg:items-start ${focused ? 'ring-2 ring-amber-300 ring-offset-2' : ''}`}>
    {item.frameReview ? <FrameReviewImages media={mediaItems} /> : primaryMedia ? <div className="relative flex h-24 w-24 items-center justify-center overflow-hidden border border-sky-100 bg-sky-50/50">
      <div className="h-full w-full" aria-label={`${reviewSourceLabel(item.sourceType)}图片，共 ${mediaItems.length} 张`}>
        <ImageViewer
          src={primaryMedia.src}
          previewSrc={primaryMedia.previewSrc}
          alt={primaryMedia.alt}
          videoUrl={primaryMedia.livePhoto?.videoUrl ?? null}
          gallery={galleryItems}
          imageClassName="h-full w-full object-cover"
          buttonClassName="block h-full w-full cursor-zoom-in overflow-hidden text-left"
        />
      </div>
      {primaryMedia.livePhoto ? (
        <span className="pointer-events-none absolute left-1 top-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-black leading-none text-white">
          LIVE{primaryMedia.livePhoto.durationMs ? ` · ${(primaryMedia.livePhoto.durationMs / 1000).toFixed(1)}s` : ''}
        </span>
      ) : null}
    </div> : item.sourceType === 'POST' ? null : <div className="flex h-24 w-24 items-center justify-center overflow-hidden border border-sky-100 bg-sky-50/50">
      <span className="px-2 text-center text-xs font-black text-sky-700">{item.sourceType === 'SALON' ? '沙龙' : '审核项'}</span>
    </div>}
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2"><span className="bg-sky-50 px-2 py-1 text-[10px] font-black text-brand-700">{reviewSourceLabel(item.sourceType)}</span>{item.sourceType === 'SALON' ? <span className="bg-violet-50 px-2 py-1 text-[10px] font-black text-violet-700">类型：{item.reviewKind === 'EDIT' ? '编辑' : '投稿'}</span> : null}<span className={`px-2 py-1 text-[10px] font-black ${item.status === 'PENDING' ? 'bg-amber-50 text-amber-800' : item.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>{statusLabel(item.status)}</span>{item.sourceType === 'POST' && item.publicationStatus ? <span className="bg-violet-50 px-2 py-1 text-[10px] font-black text-violet-800">{getPostPublicationLabel({ moderationStatus: item.status, publicationStatus: item.publicationStatus })}</span> : null}<h3 className="min-w-0 break-words text-lg font-black text-brand-950">{item.title}</h3></div>
      {item.sourceType === 'POST' && item.scheduledPublishAt ? <p className="mt-2 text-xs font-black text-violet-700">计划发布时间：{formatScheduledPostTime(item.scheduledPublishAt)}（北京时间）</p> : null}
      <p className="mt-2 text-xs font-bold text-slate-500">作者：{item.author.name}{item.author.uid !== null ? `（UID ${item.author.uid}）` : ''} · 提交于 {formatDate(item.createdAt)}</p>
      {mediaItems.some((media) => media.livePhoto) ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs font-black text-amber-800">
          <span className="bg-amber-50 px-2 py-1">含实况照片 {mediaItems.filter((media) => media.livePhoto).length} 个，需一并审核动态画面与声音</span>
          {mediaItems.some((media) => media.livePhoto?.hasAudio) ? <span className="bg-amber-100 px-2 py-1">含现场声音</span> : null}
        </p>
      ) : null}
      {mediaItems.some((media) => media.video) ? <div className="mt-3 flex flex-wrap gap-2">
        {mediaItems.filter((media) => media.video).map((media, index) => (
          <button key={media.id} type="button" aria-pressed={playingVideoId === media.id}
            onClick={() => setPlayingVideoId(playingVideoId === media.id ? null : media.id)}
            className="rounded border border-sky-200 px-3 py-2 text-xs font-bold text-brand-700">
            {playingVideoId === media.id ? '关闭视频' : `预览视频 ${index + 1}`}
            {media.video?.durationMs != null ? ` · ${(media.video.durationMs / 1000).toFixed(1)} 秒` : ''}
          </button>
        ))}
      </div> : null}
      {playingVideo?.video ? <div className="mt-3">
        <AccountMediaVideo key={playingVideo.id} className="max-h-[50vh] max-w-full rounded bg-black" controls playsInline preload="none"
          poster={playingVideo.previewSrc || playingVideo.src} src={playingVideo.video.videoUrl} aria-label="审核视频" />
        {item.body && item.body !== item.summary ? <details className="mt-2 whitespace-pre-wrap break-words text-sm">
          <summary>查看完整正文</summary>{item.body}
        </details> : null}
      </div> : null}
      {item.postDetails ? <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-black text-slate-600">
        <span>投稿分区：<span className="text-brand-700">{item.postDetails.boardName}</span></span>
        {item.actions.approve ? <label className="flex items-center gap-1.5">发布分区：
          <select value={boardSelection} disabled={busy} onChange={(event) => onBoardChange?.(event.target.value)} className="max-w-56 rounded-lg border border-sky-100 bg-white px-2 py-1.5 text-xs font-black text-brand-950 outline-none focus:border-brand-500 disabled:opacity-60">
            {item.postDetails.boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}
          </select>
        </label> : null}
        {boardChanged ? <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-700">已调整分区：{item.postDetails.boardName} → {item.postDetails.boards.find((board) => board.id === boardSelection)?.name || boardSelection}</span> : null}
      </div> : null}
      <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6 text-slate-600">{item.summary || (item.frameReview ? '未填写投稿说明' : '暂无摘要')}</p>
      {item.frameReview?.publishing ? <p className="mt-2 text-xs font-bold text-amber-800">上架尚未完成，可重新点击通过继续处理，不会重复创建商品。</p> : null}
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs font-bold text-slate-400">{item.category ? <span>{item.sourceType === 'SALON' ? '分区：' : ''}{item.category}</span> : null}{item.relatedEntity ? <span>{item.sourceType === 'SALON' ? '关联演唱会：' : ''}{item.relatedEntity}</span> : null}<span>最终审核：{formatDate(item.reviewedAt)}</span>{item.reviewer ? <span>审核人：{item.reviewer.name}</span> : null}</p>
      {item.rejectReason ? <p className="mt-2 break-words border-l-2 border-red-300 pl-2 text-xs font-bold text-red-700">拒绝原因：{item.rejectReason}</p> : null}
    </div>
    <div className="w-fit min-w-0 max-w-full lg:w-48">
      {item.status === 'PENDING' ? <div className="flex w-full min-w-0 flex-nowrap gap-2">
        {item.actions.approve ? <button type="button" onClick={onApprove} disabled={busy} className="min-h-10 min-w-0 flex-1 bg-emerald-700 px-3 py-2 text-center text-xs font-black text-white disabled:opacity-50">通过</button> : null}
        {item.actions.reject ? <button type="button" onClick={onReject} disabled={busy} className="min-h-10 min-w-0 flex-1 border border-red-200 px-3 py-2 text-center text-xs font-black text-red-700 disabled:opacity-50">拒绝</button> : null}
      </div> : <div className="flex w-full flex-wrap gap-2">
        {item.actions.edit && item.actions.editUrl ? <Link href={item.actions.editUrl} className="min-h-9 border border-slate-200 px-3 py-2 text-center text-xs font-black text-slate-600">{item.frameReview ? '管理头像框' : '修改资料'}</Link> : null}
        {item.actions.reject ? <button type="button" onClick={onReject} disabled={busy} className="min-h-9 border border-red-200 px-3 py-2 text-xs font-black text-red-700 disabled:opacity-50">拒绝</button> : null}
        {item.actions.approve ? <button type="button" onClick={onApprove} disabled={busy} className="min-h-9 bg-emerald-700 px-3 py-2 text-xs font-black text-white disabled:opacity-50">通过</button> : null}
        {item.actions.delete ? <button type="button" onClick={onDelete} disabled={busy} className="min-h-9 border border-red-300 px-3 py-2 text-xs font-black text-red-800 disabled:opacity-50">删除</button> : null}
      </div>}
    </div>
  </article>
}
