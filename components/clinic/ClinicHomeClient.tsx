'use client'

import { clinicWebDisplayHeaders } from '@/lib/clinic-display'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Pagination } from '@/components/ui/Pagination'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { UiIcon } from '@/components/UiIcon'
import { clinicCategoryOptions, type ClinicSort } from '@/lib/clinic-config'
import { confirmSessionForAction } from '@/lib/client-auth'
import {
  clearAspirinClinicListScrollStateFromStorage,
  createAspirinClinicListScrollState,
  getAspirinClinicListSessionStorage,
  matchesAspirinClinicListContext,
  readAspirinClinicListScrollStateFromHistory,
  readAspirinClinicListScrollStateFromStorage,
  updateAspirinClinicListHistoryState,
  writeAspirinClinicListScrollStateToStorage,
} from '@/lib/clinic-scroll-state'
import type { ClinicCategory } from '@prisma/client'
import type { ClinicPublicRecord } from '@/lib/clinic-service'
import { ClinicRecordCard } from './ClinicRecordCard'
import { ClinicReportDialog } from './ClinicReportDialog'

type ClinicListData = {
  items: ClinicPublicRecord[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

// 把当前列表状态（页码/筛选/排序）编码进 URL，使刷新、分享、浏览器返回都能恢复。
// 用 replaceState 而非 router.push，避免在每次翻页时新增一条历史记录。
function buildClinicListHref(page: number, category: ClinicCategory | undefined, sort: ClinicSort): string {
  const params = new URLSearchParams()
  params.set('page', String(page))
  params.set('sort', sort)
  if (category) params.set('category', category)
  return `/clinic?${params.toString()}`
}

function syncClinicListUrl(href: string, clearScrollState = false) {
  if (typeof window === 'undefined') return
  window.history.replaceState(updateAspirinClinicListHistoryState(window.history.state, clearScrollState ? null : readAspirinClinicListScrollStateFromHistory(window.history.state)), '', href)
  if (clearScrollState) clearAspirinClinicListScrollStateFromStorage(getAspirinClinicListSessionStorage())
}

export function ClinicHomeClient({
  initialData,
  initialCategory,
  initialSort,
  isAuthenticated,
  restoreOnMount = false,
}: Readonly<{
  initialData: ClinicListData
  initialCategory?: ClinicCategory
  initialSort: ClinicSort
  isAuthenticated: boolean
  restoreOnMount?: boolean
}>) {
  const [data, setData] = useState(initialData)
  const [category, setCategory] = useState<ClinicCategory | undefined>(initialCategory)
  const [sort, setSort] = useState<ClinicSort>(initialSort)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [aspirinPendingId, setAspirinPendingId] = useState<string | null>(null)
  const [reportTarget, setReportTarget] = useState<{ recordId: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ClinicPublicRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const latestListRequest = useRef(0)
  const skipFirstReload = useRef(true)
  const listTopRef = useRef<HTMLElement | null>(null)
  const pendingScrollTopRef = useRef(false)
  const restoreAttemptedRef = useRef(false)

  async function load(page = 1, nextCategory = category, nextSort = sort, options: { scrollToTop?: boolean } = {}) {
    const request = ++latestListRequest.current
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ page: String(page), sort: nextSort })
    if (nextCategory) params.set('category', nextCategory)
    try {
      const response = await fetch(`/api/clinic/records?${params.toString()}`, { cache: 'no-store', headers: clinicWebDisplayHeaders })
      const body = await response.json().catch(() => null) as { ok?: boolean; data?: ClinicListData; message?: string }
      if (!response.ok || !body?.ok || !body.data) throw new Error(body?.message || '门诊系统暂时有点忙，请稍后再试。')
      if (request !== latestListRequest.current) return
      if (options.scrollToTop) pendingScrollTopRef.current = true
      setData(body.data)
    } catch (requestError) {
      if (request === latestListRequest.current && !(requestError instanceof DOMException && requestError.name === 'AbortError')) setError(requestError instanceof Error ? requestError.message : '门诊系统暂时有点忙，请稍后再试。')
    } finally {
      if (request === latestListRequest.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (skipFirstReload.current) {
      skipFirstReload.current = false
      return
    }
    void load(1, category, sort, { scrollToTop: true })
    syncClinicListUrl(buildClinicListHref(1, category, sort), true)
    // category and sort intentionally trigger one stable reload path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, sort])

  useEffect(() => {
    if (!pendingScrollTopRef.current) return
    pendingScrollTopRef.current = false
    const frame = window.requestAnimationFrame(() => {
      listTopRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [data])

  useEffect(() => {
    if (restoreAttemptedRef.current) return
    restoreAttemptedRef.current = true

    const navigationEntries = typeof window.performance?.getEntriesByType === 'function'
      ? window.performance.getEntriesByType('navigation')
      : []
    const navigationEntry = navigationEntries[0] as PerformanceNavigationTiming | undefined
    if (navigationEntry?.type === 'reload') {
      window.history.replaceState(updateAspirinClinicListHistoryState(window.history.state, null), '', window.location.href)
      clearAspirinClinicListScrollStateFromStorage(getAspirinClinicListSessionStorage())
      return
    }

    const context = { pathname: '/clinic', page: data.page, filter: category || '', sort, search: '', tab: 'records' }
    const storage = getAspirinClinicListSessionStorage()
    const candidates = [
      readAspirinClinicListScrollStateFromHistory(window.history.state),
      restoreOnMount ? readAspirinClinicListScrollStateFromStorage(storage) : null,
    ]
    const pending = candidates.find((value) => value && matchesAspirinClinicListContext(value, context))
    if (!pending) return

    const frame = window.requestAnimationFrame(() => {
      const target = pending.anchorPostId
        ? Array.from(document.querySelectorAll<HTMLElement>('[data-post-id]')).find((element) => element.dataset.postId === pending.anchorPostId)
        : null
      if (target) target.scrollIntoView({ behavior: 'auto', block: 'center' })
      else window.scrollTo({ top: pending.scrollY, behavior: 'auto' })
      window.history.replaceState(updateAspirinClinicListHistoryState(window.history.state, null), '', window.location.href)
      clearAspirinClinicListScrollStateFromStorage(storage)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [category, data.page, restoreOnMount, sort])

  async function requireLogin() {
    if (isAuthenticated) return true
    return confirmSessionForAction('clinic.home.action', window.location.pathname)
  }

  async function handleAspirin(record: ClinicPublicRecord) {
    if (!(await requireLogin()) || aspirinPendingId === record.id) return
    const active = record.viewerHasAspirin
    setAspirinPendingId(record.id)
    setActionMessage('')
    setData((current) => ({ ...current, items: current.items.map((item) => item.id === record.id ? { ...item, viewerHasAspirin: !active, aspirinCount: Math.max(0, item.aspirinCount + (active ? -1 : 1)) } : item) }))
    try {
      const response = await fetch(`/api/clinic/${record.id}/aspirin`, { method: active ? 'DELETE' : 'POST' })
      const body = await response.json().catch(() => null) as { ok?: boolean; data?: { count?: number }; message?: string }
      if (!response.ok || !body?.ok) throw new Error(body?.message || '药效没有记录下来，请稍后再试。')
      if (typeof body.data?.count === 'number') setData((current) => ({ ...current, items: current.items.map((item) => item.id === record.id ? { ...item, aspirinCount: body.data!.count! } : item) }))
    } catch (requestError) {
      await load(data.page)
      setActionMessage(requestError instanceof Error ? requestError.message : '药效没有记录下来，请稍后再试。')
    } finally {
      setAspirinPendingId(null)
    }
  }

  async function openReport(target: { recordId: string }) {
    if (await requireLogin()) setReportTarget(target)
  }

  async function confirmDeleteRecord() {
    if (!deleteTarget || deleting) return
    if (!(await requireLogin())) return
    const target = deleteTarget
    setDeleting(true)
    setActionMessage('')
    try {
      const response = await fetch(`/api/clinic/${target.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: target.canModerateDelete ? '管理员删除违规病历' : undefined }),
      })
      const body = await response.json().catch(() => null) as { ok?: boolean; message?: string }
      if (!response.ok || !body?.ok) throw new Error(body?.message || '病历删除失败，请稍后再试。')
      const nextTotal = Math.max(0, data.total - 1)
      setData((current) => ({
        ...current,
        items: current.items.filter((item) => item.id !== target.id),
        total: nextTotal,
        totalPages: Math.max(1, Math.ceil(nextTotal / current.pageSize)),
      }))
      setDeleteTarget(null)
      setActionMessage('病历已删除。')
    } catch (requestError) {
      setActionMessage(requestError instanceof Error ? requestError.message : '病历删除失败，请稍后再试。')
    } finally {
      setDeleting(false)
    }
  }

  function changeCategory(next: ClinicCategory | undefined) {
    setCategory(next)
  }

  function saveScrollStateBeforeDetail(anchorPostId: string) {
    if (typeof window === 'undefined') return
    const state = createAspirinClinicListScrollState({
      pathname: window.location.pathname,
      page: data.page,
      filter: category || '',
      sort,
      search: '',
      tab: 'records',
      anchorPostId,
      scrollY: window.scrollY,
      listHref: buildClinicListHref(data.page, category, sort),
      savedAt: Date.now(),
    })
    window.history.replaceState(updateAspirinClinicListHistoryState(window.history.state, state), '', window.location.href)
    writeAspirinClinicListScrollStateToStorage(getAspirinClinicListSessionStorage(), state)
  }

  // 当前列表 URL（含页码/筛选/排序），用于帖子详情返回时精准恢复。
  const listReturnHref = buildClinicListHref(data.page, category, sort)

  return (
    <main className="clinic-page-shell">
      <header className="clinic-hero clinic-home-hero">
        <div className="clinic-hero-copy">
          <p className="clinic-kicker"><UiIcon name="stethoscope" /> ECFC · 病友门诊</p>
          <h1>阿士匹灵门诊部</h1>
          <p>今日有咩唔舒服？入嚟坐低讲。</p>
          <div className="clinic-hero-actions">
            <Link href="/clinic/new" className="clinic-primary-button"><span aria-hidden="true">＋</span> 我要挂号</Link>
            <Link href="/clinic/daily-report" className="clinic-text-link">今日门诊 →</Link>
            {isAuthenticated ? <Link href="/clinic/me" className="clinic-text-link">我的门诊 →</Link> : <Link href="/login?redirect=%2Fclinic" className="clinic-text-link">登录后参与互动 →</Link>}
          </div>
        </div>
        <aside className="clinic-hero-info" aria-label="门诊概览">
          <div className="clinic-studio-pulse">
            <div><span>{category ? '当前分类病历' : '公开病历'}</span><strong>{loading || error ? '—' : data.total}</strong></div>
            <svg viewBox="0 0 180 48" aria-hidden="true" focusable="false"><path className="clinic-pulse-grid" d="M0 12H180 M0 24H180 M0 36H180"/><path className="clinic-pulse-path" pathLength="100" d="M1 28H47l10-9 8 9h12l9 11 10-31 10 33 11-13h11l9-6 8 6h34"/></svg>
          </div>
          <details className="clinic-studio-about"><summary>门诊说明</summary>
          <div className="clinic-info-card">
            <p>这里是阿士匹灵门诊部。</p>
            <p>主要提供给需要挂号、会诊的 EF，聊聊最近的烦恼，听听大家的意见。</p>
            <p>门诊发帖及参与会诊不会获得任何挂号费、经验或其他奖励。</p>
            <p>如果只是想聊天、分享日常或水帖，请前往 E院广场。</p>
          </div>
          </details>
        </aside>
      </header>

      <nav className="clinic-category-nav" aria-label="门诊分类">
        <button type="button" aria-pressed={!category} className={!category ? 'is-active' : ''} onClick={() => changeCategory(undefined)}>候诊大厅</button>
        {clinicCategoryOptions.map((item) => <button type="button" key={item.value} aria-pressed={category === item.value} className={category === item.value ? 'is-active' : ''} onClick={() => changeCategory(item.value)}>{item.label}</button>)}
      </nav>

      <section className="clinic-toolbar" aria-label="病历排序">
        <div><h2>{category ? clinicCategoryOptions.find((item) => item.value === category)?.label : '候诊大厅'}</h2></div>
        <div className="clinic-sort-tabs" role="tablist" aria-label="病历排序">
          {([['latest', '最新'], ['consultations', '最多人会诊'], ['aspirin', '最多阿士匹灵']] as const).map(([value, label]) => <button type="button" key={value} role="tab" aria-selected={sort === value} className={sort === value ? 'is-active' : ''} onClick={() => setSort(value)}>{label}</button>)}
        </div>
      </section>

      {error ? <p className="clinic-inline-message clinic-list-error" role="alert">{error}<button type="button" onClick={() => void load(data.page)}>重试</button></p> : null}
      {loading ? <div className={`clinic-loading-state${data.items.length ? ' sr-only' : ' clinic-studio-skeleton'}`} role="status">正在读取候诊记录…</div> : null}
      {!loading && !data.items.length ? <section className="clinic-empty-state"><UiIcon name="stethoscope" /><p>这个分类暂无公开病历。</p><Link href="/clinic/new" className="clinic-secondary-button">来做第一位患者</Link></section> : null}
      <section ref={listTopRef} className="clinic-record-list clinic-studio-feed" aria-live="polite" aria-busy={loading}>
        {data.items.map((record) => <ClinicRecordCard key={record.id} record={record} isAuthenticated={isAuthenticated} isAspirinPending={aspirinPendingId === record.id} returnHref={listReturnHref} onOpenDetail={saveScrollStateBeforeDetail} onAspirin={(item) => void handleAspirin(item)} onReport={(target) => { void openReport(target) }} onDelete={(item) => { void (async () => { if (await requireLogin()) setDeleteTarget(item) })() }} />)}
      </section>
      {actionMessage ? <p className="clinic-inline-message clinic-action-message" role="status">{actionMessage}</p> : null}
      {data.totalPages > 1 ? <Pagination currentPage={data.page} totalPages={data.totalPages} onPageChange={(page) => { syncClinicListUrl(buildClinicListHref(page, category, sort), true); void load(page, category, sort, { scrollToTop: true }) }} disabled={loading} ariaLabel="门诊病历分页" className="clinic-pagination" /> : null}

      <footer className="clinic-disclaimer">阿士匹灵门诊部是病友交流与情绪树洞，不提供专业医疗或心理诊断。如遇真实身体或心理健康问题，请及时寻求专业帮助。</footer>
      {reportTarget ? <ClinicReportDialog target={reportTarget} onClose={() => setReportTarget(null)} /> : null}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.canModerateDelete ? '删除该病例（管理员）' : '删除我的病历'}
        description="确定删除该病例吗？该病例及其关联问诊回复将不再公开展示。"
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => { void confirmDeleteRecord() }}
        onCancel={() => { if (!deleting) setDeleteTarget(null) }}
      />
    </main>
  )
}
