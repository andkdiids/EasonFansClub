'use client'

import Link from 'next/link'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ACTIVITY_DOCK_WARM_TTL, invalidateGrowthDockCache, type GrowthDockCache } from '@/lib/activity-dock-warm'
import { formatListenDuelProgress } from '@/lib/growth-tasks/presentation'
import { RegistrationFeeHistoryDialog } from '@/components/RegistrationFeeHistoryDialog'

type GrowthView = 'today' | 'new-life'

type GrowthItem = {
  code: string
  title: string
  description: string
  reward: number
  displayReward?: string
  actionHref?: string
  frequency?: 'daily' | 'weekly' | 'once'
  existingReward?: string
  todayReward?: number
  completed?: boolean
  claimed?: boolean
  earned?: number
  progress?: number
  cap?: number
  claimable?: boolean
  capUnit?: 'points' | 'events'
}

type GrowthRewardRule = {
  code: string
  title: string
  amount: number | null
  amountLabel: string
  dailyCap?: number
  weeklyCap?: number
  maxDailyAmount?: number
  maxWeeklyAmount?: number
  unit?: '次' | '篇' | '天'
  detail?: string
  milestoneDays?: number
  claimable?: boolean
  claimed?: boolean
}

export type GrowthOverview = {
  points: number
  todayEarned: number
  weeklyMilestoneRewards?: Array<{ days: number; reward: number }>
  today: {
    dateKey: string
    total: number
    completed: number
    coreTotal: number
    coreCompleted: number
    bonusTotal: number
    bonusCompleted: number
    listTotal: number
    listCompleted: number
    complete: boolean
    items: GrowthItem[]
  }
  passive: { items: GrowthItem[] }
  week: {
    completedDays: number
    totalDays: number
    milestones: Array<{ days: number; reward: number; claimable: boolean; claimed: boolean }>
  }
  newLife: { total: number; completedCount: number; items: GrowthItem[] }
  rewardRules: Array<{ key: string; title: string; description?: string; items: GrowthRewardRule[] }>
}

function formatTodayProgress(item: GrowthItem) {
  if (item.cap && item.cap > 0) {
    const progress = `${Math.max(0, item.progress || 0)}/${item.cap}`
    return item.completed ? progress : `${progress}  ›`
  }
  if (item.completed) return '已完成'
  return item.actionHref ? '›' : ''
}

function formatPassiveProgress(item: GrowthItem) {
  const period = item.frequency === 'weekly' ? '本周' : '今日'
  const progress = item.code === 'LISTEN_DUEL_BRANCH'
    ? formatListenDuelProgress(item.progress || 0)
    : `${Math.min(item.cap || 0, Math.max(0, item.progress || 0))}/${item.cap || 0}`
  return `${period} ${progress}`
}

function isPassiveItemComplete(item: GrowthItem) {
  return Boolean(item.completed)
}

function formatRuleCaps(rule: GrowthRewardRule) {
  const unit = rule.unit || '次'
  return [
    rule.dailyCap !== undefined ? `每日最多 ${rule.dailyCap}${unit}${rule.maxDailyAmount !== undefined ? `（最多 +${rule.maxDailyAmount}）` : ''}` : '',
    rule.weeklyCap !== undefined ? `每周最多 ${rule.weeklyCap}${unit}${rule.maxWeeklyAmount !== undefined ? `（最多 +${rule.maxWeeklyAmount}）` : ''}` : '',
  ].filter(Boolean).join(' · ')
}

function GrowthActionRow({
  item,
  right,
  completed = false,
}: {
  item: GrowthItem
  right: string
  completed?: boolean
}) {
  const content = (
    <>
      <span className={`growth-item-mark ${completed ? '' : 'growth-item-mark-muted'}`} aria-hidden="true">{completed ? '✓' : '○'}</span>
      <span className="growth-item-copy"><strong>{item.title}</strong></span>
      <span className="growth-item-reward">{right}</span>
    </>
  )
  const className = `growth-item ${completed ? 'is-done' : ''}`
  return item.actionHref ? <Link href={item.actionHref} className={className}>{content}</Link> : <div className={className}>{content}</div>
}

function GrowthNewLifeRow({
  item,
  busy,
  onClaim,
}: {
  item: GrowthItem
  busy: boolean
  onClaim: () => void
}) {
  const completed = Boolean(item.completed)
  const claimed = Boolean(item.claimed)
  const className = `growth-item ${claimed ? 'is-done' : ''}`
  const mark = <span className="growth-item-mark" aria-hidden="true">{claimed ? '✓' : completed ? '●' : '○'}</span>
  const copy = <div className="growth-item-copy"><strong>{item.title}</strong><small>{item.description}</small></div>
  const destination = <span className="growth-new-life-destination" aria-hidden="true">›</span>
  const status = claimed
    ? <span className="growth-claimed">已领取</span>
    : completed
      ? <button type="button" onClick={(event) => { event.stopPropagation(); onClaim() }} disabled={busy}>{busy ? '领取中…' : `领取 +${item.reward}`}</button>
      : <span className="growth-pending">未完成</span>

  if (item.actionHref && completed && !claimed) {
    return (
      <div className={`${className} growth-new-life-row-shell`}>
        <Link href={item.actionHref} className="growth-new-life-row-link">
          {mark}
          {copy}
          <span className="growth-item-reward">+{item.reward} {destination}</span>
        </Link>
        <span className="growth-item-action">{status}</span>
      </div>
    )
  }

  if (item.actionHref) {
    return (
      <Link href={item.actionHref} className={`${className} growth-new-life-row-link`}>
        {mark}
        {copy}
        <span className="growth-item-action">{claimed ? <>{status} {destination}</> : <>{`+${item.reward}`} {destination}</>}</span>
      </Link>
    )
  }

  return (
    <div className={className}>
      {mark}
      {copy}
      <span className="growth-item-action">{status}</span>
    </div>
  )
}

export function useGrowthDockController({
  enabled,
  prewarm = false,
  onOverviewChange,
  cache,
}: {
  enabled: boolean
  prewarm?: boolean
  cache: GrowthDockCache<GrowthOverview>
  onOverviewChange?: (overview: GrowthOverview) => void
}) {
  const [overview, setOverview] = useState<GrowthOverview | null>(cache.overview)
  const [loading, setLoading] = useState(!cache.overview)
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')
  const [rewardNotice, setRewardNotice] = useState('')

  const applyOverview = useCallback((next: GrowthOverview) => {
    setOverview(next)
    onOverviewChange?.(next)
    const rewards = next.weeklyMilestoneRewards || []
    if (rewards.length) {
      const rewardText = rewards.map((item) => `+${item.reward}`).join('、')
      setRewardNotice(`本周已完成 ${next.week.completedDays} 天，获得 ${rewardText} 挂号费`)
      window.dispatchEvent(new CustomEvent('user:points-updated', {
        detail: { source: 'growth-panel', points: next.points, gainedPoints: rewards.reduce((sum, item) => sum + item.reward, 0) },
      }))
    }
  }, [onOverviewChange])

  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  // Warm snapshots are display data only; rewards are shown/announced once,
  // exclusively from a fresh successful server response.
  const commitOverview = useCallback((next: GrowthOverview) => {
    cache.overview = { ...next, weeklyMilestoneRewards: [] }
    cache.freshUntil = Date.now() + ACTIVITY_DOCK_WARM_TTL
    if (mountedRef.current) applyOverview(next)
  }, [applyOverview, cache])

  const requestOverview = useCallback(async function requestFreshOverview(refreshProfile = false, quiet = false, force = false): Promise<void> {
    if (!refreshProfile && !force && cache.overview && Date.now() < cache.freshUntil) {
      setOverview(cache.overview)
      setLoading(false)
      return
    }
    if (cache.pending && (!refreshProfile || cache.pendingReconcile)) {
      const pending = cache.pending
      await pending
      // A balance event may invalidate the old request while it was pending.
      // Never use its stale result to settle that event.
      if (cache.freshUntil === 0 && mountedRef.current) {
        if (cache.pending === pending) { cache.pending = null; cache.pendingReconcile = false }
        return requestFreshOverview(refreshProfile, quiet, true)
      }
      if (mountedRef.current) {
        setOverview(cache.overview)
        setLoading(false)
      }
      return
    }
    const requestId = ++cache.revision
    if (!quiet) { setLoading(!cache.overview); setError('') }
    const request = (async () => {
      try {
        const response = await fetch(refreshProfile ? '/api/growth/refresh' : '/api/growth', {
          method: refreshProfile ? 'POST' : 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) {
          if(response.status===401 && mountedRef.current)window.dispatchEvent(new Event('activity-dock:auth-expired'))
          throw new Error(data.message || '成长信息暂时无法加载')
        }
        if (requestId === cache.revision) commitOverview(data as GrowthOverview)
      } catch (requestError) {
        if (requestId === cache.revision && mountedRef.current && !quiet) setError(requestError instanceof Error ? requestError.message : '成长信息暂时无法加载')
      } finally {
        if (requestId === cache.revision && mountedRef.current) setLoading(false)
      }
    })()
    cache.pending = request
    cache.pendingReconcile = refreshProfile
    await request
    if (cache.pending === request) {
      cache.pending = null
      cache.pendingReconcile = false
    }
  }, [cache, commitOverview])

  // Both Growth tabs use the same account overview; changing the presentation
  // never invokes the POST reconciliation route.
  useEffect(() => {
    if (enabled || !prewarm || cache.overview || cache.pending) return
    const abort = new AbortController()
    const revision = cache.revision
    void (async () => {
      try {
        const response = await fetch('/api/growth?mode=preview', {
          credentials: 'same-origin', cache: 'no-store', signal: abort.signal,
        })
        if (abort.signal.aborted || !mountedRef.current || revision !== cache.revision) return
        if (response.status === 401) window.dispatchEvent(new Event('activity-dock:auth-expired'))
        if (!response.ok) return
        const overview = await response.json() as GrowthOverview
        if (abort.signal.aborted || !mountedRef.current || revision !== cache.revision) return
        const snapshot = { ...overview, weeklyMilestoneRewards: [] }
        cache.overview = snapshot
        // No freshUntil update: first committed Growth must still reconcile.
        setOverview(snapshot)
        setLoading(false)
      } catch {
        // Speculative failure must not alter the visible pane or cause a mutation.
      }
    })()
    return () => abort.abort()
  }, [cache, enabled, prewarm])

  useEffect(() => {
    if (!enabled) return
    const reconcile = cache.needsReconcile
    cache.needsReconcile=false
    void requestOverview(reconcile, Boolean(cache.overview))
  }, [cache, enabled, requestOverview])

  useEffect(() => {
    if (!enabled) return
    const refreshAfterProfileUpdate = () => {
      void requestOverview(true, Boolean(cache.overview), true)
    }
    const refreshAfterGrowthAction = () => {
      invalidateGrowthDockCache(cache)
      void requestOverview(false, Boolean(cache.overview), true)
    }
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'hidden') return
      void requestOverview(false, Boolean(cache.overview))
    }
    const refreshAfterPointsUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string }>).detail
      if (detail?.source === 'growth-panel') return
      refreshAfterGrowthAction()
    }
    let likesRefresh: number | undefined
    const refreshAfterLike = () => {
      cache.freshUntil = 0
      window.clearTimeout(likesRefresh)
      likesRefresh = window.setTimeout(refreshAfterGrowthAction, 220)
    }
    window.addEventListener('growth:forum-like', refreshAfterLike)
    window.addEventListener('profile-updated', refreshAfterProfileUpdate)
    window.addEventListener('checkin:completed', refreshAfterGrowthAction)
    window.addEventListener('user:points-updated', refreshAfterPointsUpdate)
    window.addEventListener('focus', refreshWhenVisible)
    window.addEventListener('pageshow', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearTimeout(likesRefresh)
      window.removeEventListener('growth:forum-like', refreshAfterLike)
      window.removeEventListener('profile-updated', refreshAfterProfileUpdate)
      window.removeEventListener('checkin:completed', refreshAfterGrowthAction)
      window.removeEventListener('user:points-updated', refreshAfterPointsUpdate)
      window.removeEventListener('focus', refreshWhenVisible)
      window.removeEventListener('pageshow', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [cache, enabled, requestOverview])

  const claim = useCallback(async (payload: { taskCode?: string; milestone?: number }, key: string) => {
    setBusyKey(key)
    setError('')
    try {
      const response = await fetch('/api/growth/claim', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.message || '当前还不能领取这份奖励')
      cache.revision++
      setLoading(false)
      commitOverview(data as GrowthOverview)
    } catch (claimError) {
      setError(claimError instanceof Error ? claimError.message : '当前还不能领取这份奖励')
    } finally {
      setBusyKey('')
    }
  }, [cache, commitOverview])

  return useMemo(() => ({ overview, loading, error, rewardNotice, busyKey, claim, requestOverview }), [overview, loading, error, rewardNotice, busyKey, claim, requestOverview])
}

type GrowthPanelProps = { view: GrowthView; cache: GrowthDockCache<GrowthOverview>; onOverviewChange?: (overview: GrowthOverview) => void }
export function GrowthPanel(props: GrowthPanelProps) {
  const controller = useGrowthDockController({ ...props, enabled: true })
  return <GrowthDockPane view={props.view} cache={props.cache} controller={controller} />
}

// The two Growth views receive one reactive controller, but retain independently scoped scroll and controls.
export const GrowthDockPane = memo(function GrowthDockPane({ view, cache, controller, feeEntry, clearFeeEntry }: {
  feeEntry?:{recordId:string|null;token:number}|null
  clearFeeEntry?:()=>void
  view: GrowthView
  cache: GrowthDockCache<GrowthOverview>
  controller: ReturnType<typeof useGrowthDockController>
}) {
  const { overview, loading, error, rewardNotice, busyKey, claim, requestOverview } = controller
  const [feeHistoryOpen, setFeeHistoryOpen] = useState(false)
  const viewportRef = useRef<HTMLDivElement>(null)
  const hasOverview = Boolean(overview)
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (viewport) viewport.scrollTop = cache.scroll[view]
  }, [cache, hasOverview, view])
  const historyDialog = <RegistrationFeeHistoryDialog key={feeEntry?.token ?? 'manual'} open={feeHistoryOpen || Boolean(feeEntry)} recordId={feeEntry?.recordId} onClose={() => {setFeeHistoryOpen(false); clearFeeEntry?.()}} />
  if (loading && !overview) return <><div className="growth-panel-state">加载中…</div>{historyDialog}</>

  if (!overview) {
    return (
      <><div className="growth-panel-state" role="alert">
        <p>{error || '成长信息暂时无法加载'}</p>
        <button type="button" onClick={() => void requestOverview(view === 'new-life', false, true)}>重试</button>
      </div>{historyDialog}</>
    )
  }

  const completedToday = overview.today.completed
  const totalTodayTasks = overview.today.total
  const weekPercent = Math.min(100, overview.week.completedDays / Math.max(1, overview.week.totalDays) * 100)

  return (
    <>
      <div ref={viewportRef} data-swipe-scroll role="region" aria-label={view === 'today' ? '今天只做一件事' : '新生活'} tabIndex={0} onScroll={(event) => { cache.scroll[view] = event.currentTarget.scrollTop }} className={`growth-panel ${view === 'today' ? 'growth-today-panel' : 'growth-new-life-panel'}`}>
        {view === 'today' ? (
          <>
            <section className="growth-today-summary" aria-label="医保余额与本周进度">
              <div className="growth-asset-row">
                <span className="growth-balance"><span>医保余额</span><strong>{overview.points}</strong></span>
                <span className="growth-today-earned" aria-label={`今日获取 +${overview.todayEarned}`}><span>今日获取</span><strong>+{overview.todayEarned}</strong></span>
                <button type="button" className="growth-fee-history-trigger" onClick={() => setFeeHistoryOpen(true)}>
                  挂号费记录 <span aria-hidden="true">›</span>
                </button>
              </div>
              <div className="growth-summary-line"><span>本周进度</span><strong>{overview.week.completedDays} / {overview.week.totalDays} 天</strong></div>
              <div className="growth-week-track" role="progressbar" aria-valuemin={0} aria-valuemax={overview.week.totalDays} aria-valuenow={overview.week.completedDays} aria-label={`本周进度 ${overview.week.completedDays} / ${overview.week.totalDays} 天`}>
                <span style={{ width: `${weekPercent}%` }} />
              </div>
            </section>

            <details className="growth-panel-section growth-reward-rules">
              <summary>奖励规则 <span aria-hidden="true">›</span></summary>
              <div className="growth-reward-rule-groups">
                {overview.rewardRules.map((group) => (
                  <section className="growth-reward-rule-group" data-reward-group={group.key} key={group.key}>
                    <h3>{group.title}</h3>
                    {group.description ? <p className="growth-reward-rule-group-description">{group.description}</p> : null}
                    <div className="growth-rule-list">
                      {group.items.map((rule) => {
                        const caps = formatRuleCaps(rule)
                        const details = [caps, rule.detail].filter(Boolean).join(' · ')
                        const amount = rule.claimed
                          ? `✓ ${rule.amountLabel} · 已领取`
                          : rule.claimable
                            ? `✓ ${rule.amountLabel}`
                            : rule.amountLabel
                        const content = (
                          <>
                            <span className="growth-rule-main">
                              <span>{rule.title}</span>
                              {details ? <small>{details}</small> : null}
                            </span>
                            <strong className="growth-rule-reward">{amount}</strong>
                          </>
                        )
                        const key = rule.milestoneDays === undefined ? rule.code : `milestone-${rule.milestoneDays}`
                        return <div className="growth-rule-row" key={key}>{content}</div>
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </details>

            <section className="growth-panel-section growth-core-list" aria-labelledby="growth-core-title">
              <div className="growth-core-heading">
                <h3 id="growth-core-title">今天只做一件事<span className="growth-core-title-note">（每日必做）</span></h3>
                <strong className="growth-core-title-progress">{completedToday}/{totalTodayTasks}</strong>
              </div>
              <div className="growth-item-list">
                {overview.today.items.map((item) => <GrowthActionRow key={item.code} item={item} right={formatTodayProgress(item)} completed={Boolean(item.completed)} />)}
              </div>
            </section>

            <details className="growth-panel-section growth-passive-section">
              <summary>之外 <span aria-hidden="true">›</span></summary>
              <div className="growth-item-list">
                {overview.passive.items.map((item) => <GrowthActionRow key={item.code} item={item} right={formatPassiveProgress(item)} completed={isPassiveItemComplete(item)} />)}
              </div>
            </details>
          </>
        ) : (
          <>
            <div className="growth-panel-intro">
              <div>
                <h2>新生活</h2>
                <p>把真正属于你的第一次，留成一份可领取的纪念。</p>
              </div>
              <div className="growth-new-life-tools">
                <strong className="growth-new-life-count">{overview.newLife.completedCount}/{overview.newLife.total}</strong>
                <button type="button" className="growth-refresh-button" onClick={() => void requestOverview(true)} disabled={loading}>
                  {loading ? '刷新中…' : '刷新'}
                </button>
              </div>
            </div>
            <div className="growth-item-list growth-new-life-list">
              {overview.newLife.items.map((item) => <GrowthNewLifeRow key={item.code} item={item} busy={busyKey === item.code} onClaim={() => void claim({ taskCode: item.code }, item.code)} />)}
            </div>
          </>
        )}
        {rewardNotice ? <p className="growth-panel-success" role="status">{rewardNotice}</p> : null}
        {error ? <p className="growth-panel-error" role="alert">{error}</p> : null}
      </div>
      {historyDialog}
    </>
  )
})
