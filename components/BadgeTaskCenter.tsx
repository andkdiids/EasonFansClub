'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { BadgeCenterTabs } from '@/components/BadgeCenterTabs'
import { BadgeImage } from '@/components/UserDisplayName'
import type { BadgeEffectType } from '@/lib/badge-types'
import styles from './BadgeTaskCenter.module.css'

type TaskItem = {
  id: string
  name: string
  description: string | null
  imageUrl: string | null
  effectType: BadgeEffectType
  rarity: string
  ruleType: string
  progress: { current: number; target: number; percentage: number }
  remainingLabel: string
  ruleLabel: string
  series: { id: string; name: string } | null
}

type Snapshot = { tracking: TaskItem[]; recommendations: TaskItem[] }

const TASKS_URL = '/api/users/me/badge-tasks'
const completionLinks: Record<string, string> = {
  CLINIC_CONSULTATION_STREAK: '/clinic',
  SHUN_STOLEN_TOTAL: '/shun-master',
  SHUN_RECOVERED_TOTAL: '/shun-master',
}

export function BadgeTaskCenter({ initialTracking, initialRecommendations, maxTracking }: { initialTracking: TaskItem[]; initialRecommendations: TaskItem[]; maxTracking: number }) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ tracking: initialTracking, recommendations: initialRecommendations })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const current = useRef(snapshot)
  const mutation = useRef<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const mounted = useRef(false)

  function apply(next: Snapshot) {
    current.current = next
    setSnapshot(next)
  }

  const refresh = useCallback(async () => {
    if (mutation.current || request.current || !mounted.current) return
    const controller = new AbortController()
    const version = generation.current
    request.current = controller
    try {
      const response = await fetch(TASKS_URL, { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) return
      const data: Snapshot = await response.json()
      if (!controller.signal.aborted && mounted.current && generation.current === version && !mutation.current && Array.isArray(data.tracking) && Array.isArray(data.recommendations)) {
        current.current = { tracking: data.tracking, recommendations: data.recommendations }
        setSnapshot(current.current)
      }
    } catch {
      // Preserve the most recent usable snapshot during background failures.
    } finally {
      if (request.current === controller) request.current = null
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    const onUpdate = () => { void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('eason-badge-task-updated', onUpdate)
    return () => {
      mounted.current = false
      request.current?.abort()
      request.current = null
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('eason-badge-task-updated', onUpdate)
    }
  }, [refresh])

  const change = async (badge: TaskItem, add: boolean) => {
    if (mutation.current) return
    const previous = current.current
    if (add && previous.tracking.length >= maxTracking) {
      setError('已达追踪上限，请先取消一个目标。')
      return
    }
    if (previous.tracking.some((item) => item.id === badge.id) === add) return
    mutation.current = badge.id
    generation.current += 1
    request.current?.abort()
    request.current = null
    setBusy(badge.id)
    setError('')
    apply(add ? {
      tracking: [...previous.tracking, badge],
      recommendations: previous.recommendations.filter((item) => item.id !== badge.id),
    } : {
      tracking: previous.tracking.filter((item) => item.id !== badge.id),
      recommendations: previous.recommendations,
    })
    let committed = false
    try {
      const response = await fetch('/api/users/me/badge-tasks/' + encodeURIComponent(badge.id), { method: add ? 'POST' : 'DELETE' })
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { message?: string } | null
        throw new Error(data?.message || '操作未完成，请稍后再试。')
      }
      committed = true
    } catch (failure) {
      if (mounted.current) {
        apply(previous)
        setError(failure instanceof Error ? failure.message : '操作未完成，请稍后再试。')
      }
    } finally {
      mutation.current = null
      if (mounted.current) setBusy(null)
      if (committed) window.dispatchEvent(new CustomEvent('eason-badge-task-updated', { detail: { badgeId: badge.id, tracked: add } }))
    }
  }

  const { tracking, recommendations } = snapshot
  const atLimit = tracking.length >= maxTracking
  const renderCard = (badge: TaskItem, tracked: boolean) => {
    const completionHref = Object.hasOwn(completionLinks, badge.ruleType) ? completionLinks[badge.ruleType] : null
    const percent = Math.max(0, Math.min(100, badge.progress.percentage))
    return (
      <article key={badge.id} className={styles.card}>
        <Link href={`/badges?badge=${encodeURIComponent(badge.id)}`} className={styles.cardIdentity}>
          <span className={styles.art}>
            {badge.imageUrl ? <BadgeImage badge={badge} size="detail" /> : <span className={styles.fallback} aria-hidden="true">◇</span>}
          </span>
          <div className={styles.identityText}>
            <span className={styles.meta}>{badge.series?.name || badge.ruleLabel}</span>
            <h3>{badge.name}</h3>
            <span className={styles.detailCue}>查看获得条件 <span aria-hidden="true">›</span></span>
          </div>
        </Link>
        <div className={styles.progressLine}>
          <span>{badge.progress.current} / {badge.progress.target}</span>
          <span>{percent}%</span>
        </div>
        <div className={styles.progress} role="progressbar" aria-label={badge.name + '完成度'} aria-valuenow={percent}>
          <span style={{ width: percent + '%' }} />
        </div>
        <div className={styles.cardFoot}>
          <span>{badge.progress.current < badge.progress.target ? badge.remainingLabel : '进度已达标，授予结果以系统记录为准'}</span>
          <div className={styles.actions}>
            {completionHref ? <Link href={completionHref}>前往完成</Link> : null}
            <button type="button" data-tracked={tracked} onClick={() => void change(badge, !tracked)} disabled={Boolean(busy) || (!tracked && atLimit)}>
              {busy === badge.id ? '处理中…' : tracked ? '取消追踪' : '追踪'}
            </button>
          </div>
        </div>
      </article>
    )
  }

  return <section className={'badge-center-page ' + styles.page}>
    <header className="badge-center-heading">
      <div><h1>勋章任务</h1><p>选出你想收藏的勋章，看看离达成条件还有多远。</p></div>
    </header>
    <BadgeCenterTabs active="tasks" />
    <section aria-labelledby="badge-task-tracking">
      <div className={styles.sectionHeading}>
        <h2 id="badge-task-tracking">正在追踪</h2>
        <span className={styles.count} role="status" aria-label={'已追踪 ' + tracking.length + ' 枚，最多 ' + maxTracking + ' 枚'}>{tracking.length} / {maxTracking}</span>
      </div>
      {atLimit ? <p className={styles.limit}>已达追踪上限，取消一个目标后即可继续添加。</p> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {tracking.length ? <div className={styles.grid}>{tracking.map((badge) => renderCard(badge, true))}</div> : <p className={styles.empty}>还没有追踪目标。可从下方推荐或展览馆挑选勋章。</p>}
    </section>
    <section aria-labelledby="badge-task-recommended">
      <div className={styles.sectionHeading}><h2 id="badge-task-recommended">推荐给你</h2><span>按接近达成的程度推荐</span></div>
      {recommendations.length ? <div className={styles.grid}>{recommendations.map((badge) => renderCard(badge, false))}</div> : <p className={styles.empty}>暂时没有合适的推荐目标。</p>}
    </section>
  </section>
}