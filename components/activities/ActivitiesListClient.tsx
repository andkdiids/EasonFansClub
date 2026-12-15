'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ActivityMyRegistrations } from '@/components/activities/ActivityMyRegistrations'
import { ActivityCard } from '@/components/activities/ActivityCard'
import { activityDisplayStatusLabels, activityTypeLabels, activityTypeValues, type ActivityView } from '@/lib/activity'

import type { ActivityDiscoveryPage, ActivityDiscoveryStatus } from '@/lib/activity-discovery'

export function ActivitiesListClient({ initialDiscovery, isAuthenticated = false }: Readonly<{ initialDiscovery: ActivityDiscoveryPage; isAuthenticated?: boolean }>) {
  const [status, setStatus] = useState<ActivityDiscoveryStatus>('ONGOING')
  const [type, setType] = useState<'ALL' | ActivityView['type']>('ALL')
  const [query, setQuery] = useState('')
  const [draftType,setDraftType]=useState<'ALL'|ActivityView['type']>('ALL')
  const filterPanel=useRef<HTMLDetailsElement>(null)
  const [view, setView] = useState<'activities' | 'mine'>('activities')
  const [myParticipations, setMyParticipations] = useState<Array<{ activity: ActivityView; submissionCount: number; formSubmissionCount?: number; approvedSubmissionCount: number; pendingSubmissionCount: number; rejectedSubmissionCount: number; status: string; countedInActivity: boolean; rewardStatus: string }>>([])
  const [mineLoading, setMineLoading] = useState(false)
  const [mineError, setMineError] = useState(false)
  const [mineReloadKey, setMineReloadKey] = useState(0)
  useEffect(() => {
    if (!isAuthenticated) { setMyParticipations([]); setMineLoading(false); return }
    let active = true
    setMineLoading(true)
    setMineError(false)
    void fetch('/api/activities/me/topic-participations?page=1&pageSize=50', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('LOAD_FAILED')
        return await response.json() as { participations?: typeof myParticipations }
      })
      .then((data) => { if (active) setMyParticipations(Array.isArray(data.participations) ? data.participations : []) })
      .catch(() => { if (active) setMineError(true) })
      .finally(() => { if (active) setMineLoading(false) })
    return () => { active = false }
    // Loading/view state must not cancel its own request before it can settle.
  }, [isAuthenticated, mineReloadKey])
  const participationByActivity = useMemo(() => new Map(myParticipations.map((item) => [item.activity.id, item])), [myParticipations])
  const [discovery, setDiscovery] = useState(initialDiscovery)
  const [page, setPage] = useState(1)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const listCache = useRef(new Map([[JSON.stringify(['ONGOING','ALL','',1]), initialDiscovery]]))

  const restoration = useRef<number|null>(null)
  const [ready,setReady] = useState(false)
  useEffect(()=>{
    try{
      const raw=sessionStorage.getItem('activity-discovery-return-v1')
      if(raw){
        sessionStorage.removeItem('activity-discovery-return-v1')
        const saved=JSON.parse(raw) as {at:number;scroll:number;status:ActivityDiscoveryStatus;type:'ALL'|ActivityView['type'];query:string;page:number;result:ActivityDiscoveryPage}
        if(Date.now()-saved.at<120_000 && Array.isArray(saved.result?.activities) && ['ALL','ONGOING','UPCOMING','ENDED'].includes(saved.status) && Number.isFinite(saved.scroll)){
          listCache.current.set(JSON.stringify([saved.status,saved.type,saved.query.trim(),saved.page]),saved.result)
          restoration.current=saved.scroll
          setStatus(saved.status);setType(saved.type);setQuery(saved.query);setPage(saved.page);setDiscovery(saved.result)
          setReload(1)
        }
      }
    }catch{ /* history is optional when storage is unavailable */ }
    setReady(true)
  },[])
  useEffect(()=>{
    if(!ready||restoration.current===null)return
    const top=restoration.current
    restoration.current=null
    const frame=requestAnimationFrame(()=>window.scrollTo({top,behavior:'instant'}))
    return ()=>cancelAnimationFrame(frame)
  },[ready])
  function rememberActivityPosition(){
    try{sessionStorage.setItem('activity-discovery-return-v1',JSON.stringify({at:Date.now(),scroll:window.scrollY,status,type,query,page,result:discovery}))}catch{ /* optional cache */ }
  }

  useEffect(() => {
    if (!ready || view !== 'activities') return
    const normalizedQuery = query.trim()
    const key = JSON.stringify([status,type,normalizedQuery,page])
    const cached = listCache.current.get(key)
    if (cached && reload === 0) { setDiscovery(cached); setLoading(false); setLoadFailed(false); return }
    const abort = new AbortController()
    setLoading(true); setLoadFailed(false)
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ status, type, q: normalizedQuery, page: String(page) })
        const response = await fetch('/api/activities?'+params, { signal: abort.signal })
        if (!response.ok) throw new Error('Could not load activities')
        const result = await response.json() as ActivityDiscoveryPage
        if (abort.signal.aborted) return
        listCache.current.set(key,result)
        if (listCache.current.size > 24) listCache.current.delete(listCache.current.keys().next().value!)
        setDiscovery(result)
      } catch {
        if (!abort.signal.aborted) setLoadFailed(true)
      } finally {
        if (!abort.signal.aborted) setLoading(false)
      }
    },normalizedQuery ? 250 : 0)
    return () => { window.clearTimeout(timer); abort.abort() }
  }, [status, type, query, page, reload, view, ready])
  const filtered = discovery.activities

  return (
    <section>
      <div role="tablist" aria-label="活动浏览范围" className="mb-3 flex justify-center gap-8 border-b border-[var(--border)]">
        <button type="button" role="tab" aria-selected={view === 'activities'} onClick={() => setView('activities')} className={`-mb-px border-b-2 px-2 py-2.5 text-sm font-semibold transition-colors ${view === 'activities' ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-transparent text-[var(--foreground-muted)]'}`}>活动列表</button>
        {isAuthenticated ? <button type="button" role="tab" aria-selected={view === 'mine'} onClick={() => setView('mine')} className={`-mb-px border-b-2 px-2 py-2.5 text-sm font-semibold transition-colors ${view === 'mine' ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-transparent text-[var(--foreground-muted)]'}`}>我的参与</button> : null}
      </div>
      {view === 'mine' ? <div aria-live="polite">
        <ActivityMyRegistrations />
        <h2 className="mb-2 text-base font-semibold">话题活动记录</h2>
        {mineLoading ? <p className="py-8 text-center text-sm font-bold text-[var(--foreground-muted)]">正在加载我的参与…</p> : mineError ? <button type="button" onClick={() => { setMineError(false); setMineReloadKey((key) => key + 1) }} className="w-full py-8 text-center text-sm font-bold text-[var(--danger)]">加载失败，点击重试</button> : myParticipations.length ? <div className="grid gap-3 sm:grid-cols-2">{myParticipations.map((item) => <article key={item.activity.id} className="rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4"><div className="flex items-start justify-between gap-3"><Link href={`/activities/${item.activity.id}`} className="font-black text-[var(--foreground)]">{item.activity.title}</Link><span className="shrink-0 text-xs font-black text-[var(--primary)]">{item.status === 'APPROVED' ? '已通过' : item.status === 'PENDING' ? '待审核' : item.status === 'REJECTED' ? '未通过' : '尚未提交参与评论'}</span></div><p className="mt-2 text-xs text-[var(--foreground-muted)]">参与评论 {item.submissionCount} 条 · 通过 {item.approvedSubmissionCount} 条{item.countedInActivity ? ' · 已计入 1 次活动参与' : ''}</p>{item.formSubmissionCount ? <p className="mt-1 text-xs text-[var(--foreground-muted)]">表单已提交 {item.formSubmissionCount} 份 · <Link href={`/activities/${item.activity.id}#topic-activity-form-${item.activity.id}`} className="text-[var(--primary)]">查看资料与回复</Link></p> : null}<p className="mt-1 text-xs font-bold text-[var(--foreground-muted)]">奖励：{item.rewardStatus === 'GRANTED' ? '已发放' : item.rewardStatus === 'PENDING' ? '待发放' : item.rewardStatus === 'FAILED' || item.rewardStatus === 'PARTIAL' ? '发放处理中' : item.rewardStatus === 'NOT_ELIGIBLE' ? '无奖励资格' : item.rewardStatus === 'CANCELLED' ? '已取消' : item.rewardStatus}</p>{item.activity.activityPostId ? <Link href={`/posts/${item.activity.activityPostId}`} className="mt-3 inline-block text-xs font-black text-[var(--primary)]">查看活动讨论 →</Link> : null}</article>)}</div> : <p className="rounded-sm border border-dashed border-[var(--border)] py-10 text-center text-sm font-bold text-[var(--foreground-muted)]">还没有话题活动参与记录。</p>}
      </div> : <>
      <div className="flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">搜索活动</span>
          <input type="search" disabled={!ready} value={query} onChange={event=>{setQuery(event.target.value);setPage(1);setReload(0)}} placeholder="搜索活动" className="min-h-10 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)]" />
        </label>
        <details ref={filterPanel} className="activity-type-filter shrink-0">
          <summary aria-label="筛选活动类型" title="筛选活动类型" onClick={()=>setDraftType(type)} className="grid size-10 cursor-pointer list-none place-items-center rounded-full border border-[var(--border)] text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7"><path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M7 12h10m-7 5h4"/></svg>
            {type!=='ALL'?<span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[var(--primary)]" />:null}
          </summary>
          <div className="activity-type-options rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-lg" aria-label="活动类型">
            <p className="mb-2 text-sm font-semibold">活动类型</p>
            <div className="grid max-h-[45dvh] grid-cols-2 gap-2 overflow-auto text-sm">
              {(['ALL',...activityTypeValues] as const).map(option=><button key={option} type="button" disabled={!ready} aria-pressed={draftType===option} onClick={()=>setDraftType(option)} className={'min-h-9 rounded-lg border px-2 text-left '+(draftType===option?'border-[var(--primary)] text-[var(--primary)]':'border-[var(--border)]')}>{option==='ALL'?'全部类型':activityTypeLabels[option]}</button>)}
            </div>
            <div className="mt-3 flex justify-end gap-2 text-sm">
              <button type="button" disabled={!ready} className="min-h-9 px-2" onClick={()=>setDraftType('ALL')}>重置</button>
              <button type="button" disabled={!ready} className="min-h-9 rounded-full bg-[var(--primary)] px-4 text-[var(--primary-foreground)]" onClick={()=>{setType(draftType);setPage(1);setReload(0);if(filterPanel.current)filterPanel.current.open=false}}>确认</button>
            </div>
          </div>
        </details>
      </div>

      <div role="group" aria-label="活动状态" className="mt-3 flex gap-1 sm:gap-2">{(['ALL', 'ONGOING', 'UPCOMING', 'ENDED'] as const).map((item) => <button key={item} type="button" disabled={!ready} aria-pressed={status === item} onClick={() => { setStatus(item); setPage(1); setReload(0) }} className={`min-h-9 flex-1 whitespace-nowrap rounded-full border px-1 text-xs font-semibold sm:flex-none sm:px-3 ${status === item ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-[var(--border)] text-[var(--foreground-muted)]'}`}>{item === 'ALL' ? '全部活动' : activityDisplayStatusLabels[item]}</button>)}</div>
      <div className="mt-4 flex items-center justify-between gap-3 text-sm font-bold text-[var(--foreground-muted)]">
        <span>共 {discovery.total} 个活动</span>
        {query || status !== 'ONGOING' || type !== 'ALL' ? <button type="button" onClick={() => { setQuery(''); setStatus('ONGOING'); setType('ALL'); setPage(1); setReload(0) }} className="font-black text-[var(--primary)] underline underline-offset-4">清除筛选</button> : null}
      </div>
      {loading ? <p role="status" className="mt-2 text-sm text-[var(--foreground-muted)]">正在更新活动…</p> : null}
      {loadFailed ? <button type="button" onClick={() => setReload(value=>value+1)} className="mt-2 text-sm text-[var(--primary)]">加载失败，重试</button> : null}

      {filtered.length ? <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">{filtered.map((activity) => <ActivityCard key={activity.id} activity={activity} participation={participationByActivity.get(activity.id)} onNavigate={rememberActivityPosition} />)}</div> : <div className="mt-3 rounded-sm border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center font-bold text-[var(--foreground-muted)]">{Boolean(query || type !== 'ALL' || status !== 'ONGOING') ? '没有符合条件的活动。' : <>目前还没有活动。<br /><span className="text-xs font-semibold">新的活动发布后会出现在这里。</span></>}</div>}
      {discovery.pageCount > 1 ? <nav aria-label="活动分页" className="mt-4 flex items-center justify-center gap-4 text-sm">
        <button type="button" disabled={loading || page<=1} onClick={()=>setPage(value=>value-1)}>上一页</button>
        <span>{discovery.page} / {discovery.pageCount}</span>
        <button type="button" disabled={loading || page>=discovery.pageCount} onClick={()=>setPage(value=>value+1)}>下一页</button>
      </nav> : null}

      </>}
    </section>
  )
}
