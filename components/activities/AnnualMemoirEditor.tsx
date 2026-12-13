'use client'

import { TopicActivityRewardOperations } from '@/components/activities/TopicActivityRewardOperations'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { ActivityView } from '@/lib/activity'
import { memoirTimeFields, parseMemoirYear, toMemoirShanghaiInput, validateMemoirAdminInput } from '@/lib/annual-memoir-admin'
import { annualMemoirPlatforms } from '@/lib/annual-memoir-platforms'
import { ActivityImageUploader, uploadActivityImage, type ActivityImageSelection } from './ActivityImageUploader'

type Schedule = Record<keyof typeof memoirTimeFields, string>
type Config = Schedule & { enabled: boolean; reservationPoints: number; reservationBadgeId: string | null; annualBadgeId: string | null; showInActivityCenter: boolean; statisticsLockedAt: string | null; year: number; reservationOpensAt: string; statisticsStartAt: string; statisticsEndAt: string }
type Outstanding = { id: string; user: { uid: number } }
type Stats = { reservations: number; reports: number; notified: number; settled: number; medals: number; points: number }
type Props = { activity?: ActivityView; badges: { id: string; name: string }[]; onSaved?: (id: string, activity?: ActivityView) => void }

export function AnnualMemoirEditor({ activity, badges, onSaved }: Props) {
  const url = activity ? '/api/admin/activities/' + encodeURIComponent(activity.id) + '/annual-memoir' : '/api/admin/activities'
  const [loaded, setLoaded] = useState<{ config: Config; platformPoints: number[]; outstanding: Outstanding[]; stats: Stats; shareRewardTiming?: { rewardGrantAt?: string | null } | null } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [errorField, setErrorField] = useState('')
  const [draftYear, setDraftYear] = useState('2026')
  const [image, setImage] = useState<ActivityImageSelection | null>(null)
  const [savedCover, setSavedCover] = useState(activity?.coverUrl ?? null)
  const [pointsEnabled, setPointsEnabled] = useState(true)
  const [badgeEnabled, setBadgeEnabled] = useState(false)
  useEffect(() => {
    if (!activity) return
    const controller = new AbortController()
    fetch(url, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      const data = await response.json()
      if (!response.ok || !data.config) throw new Error()
      setLoaded(data)
      setPointsEnabled(data.config.reservationPoints > 0)
      setBadgeEnabled(!!data.config.reservationBadgeId)
    }).catch(() => { if (!controller.signal.aborted) setMessage('无法读取年度活动配置。') })
    return () => controller.abort()
  }, [activity, url])
  async function save(fields: HTMLFieldSetElement) {
    if (saving.current) return
    const fail = (text: string, field = '') => {
      setMessage(text)
      setErrorField(field)
      requestAnimationFrame(() => {
        const invalid = field ? fields.querySelector<HTMLElement>('[name="' + CSS.escape(field) + '"]') : null
        const notice = fields.parentElement?.querySelector<HTMLElement>('[role="alert"]')
        ;(invalid ?? notice)?.scrollIntoView({ block: 'center' })
        ;(invalid ?? notice)?.focus({ preventScroll: true })
      })
    }
    const input = (name: string) => fields.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[name="' + name + '"]')!
    const check = (name: string) => (input(name) as HTMLInputElement).checked
    const basic = { title: input('memoirTitle').value, subtitle: input('memoirSubtitle').value,
      description: input('memoirDescription').value, isFeatured: check('memoirFeatured'), pinToPlaza: check('memoirPlaza') }
    if (!basic.title.trim()) { fail('请填写活动标题。', 'memoirTitle'); return }
    if (!basic.description.trim()) { fail('请填写活动介绍。', 'memoirDescription'); return }
    const schedule = Object.fromEntries(Object.keys(memoirTimeFields).map((key) => [key, input(key).value]))
    const year = parseMemoirYear({ year: loaded?.config.year ?? Number(draftYear) })
    if (year === null) { fail('请填写有效的活动年份。', 'memoirYear'); return }
    const annualMemoir = { ...schedule, year, enabled: activity ? check('memoirEnabled') : false,
      showInActivityCenter: check('memoirCenter'), reservationPoints: pointsEnabled ? Number(input('memoirPoints').value) : 0,
      reservationBadgeId: badgeEnabled ? input('reservationBadgeId').value : '', annualBadgeId: input('annualBadgeId').value }
    if (badgeEnabled && !annualMemoir.reservationBadgeId) { fail('请选择预约勋章。', 'reservationBadgeId'); return }
    const validation = validateMemoirAdminInput(annualMemoir, year)
    if (!validation.ok) { fail(validation.message, validation.field); return }
    const platformPoints = annualMemoirPlatforms.map(([key]) => Number(input('points-' + key).value))
    const invalidPlatform = platformPoints.findIndex((points) => !Number.isInteger(points) || points < 0 || points > 2_000_000_000)
    if (invalidPlatform >= 0) { fail('平台奖励必须是有效的非负整数。', 'points-' + annualMemoirPlatforms[invalidPlatform][0]); return }
    saving.current = true
    setBusy(true)
    setMessage('')
    setErrorField('')
    try {
      const coverUrl = image?.file ? await uploadActivityImage(image.file) : image?.removed ? null : savedCover
      setSavedCover(coverUrl)
      const base = { ...basic, coverUrl }
      const body = activity ? { ...annualMemoir, activity: base, platformPoints, confirmMergedStart: input('confirmMergedStart') ? check('confirmMergedStart') : false } : { ...base, annualMemoir, platformPoints }
      const response = await fetch(url, { method: activity ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await response.json().catch(() => null)
      if (!response.ok || (!activity && typeof data?.activity?.id !== 'string')) {
        fail(typeof data?.message === 'string' ? data.message : '保存失败（HTTP ' + response.status + '）。请检查会话后重试。', typeof data?.field === 'string' ? data.field : undefined)
        return
      }
      if (!activity) {
        window.location.assign('/admin/activities/' + encodeURIComponent(data.activity.id) + '/annual-memoir-edit?created=1')
        return
      }
      setMessage('年度活动已保存。')
      onSaved?.(activity.id, { ...activity, ...base })
    } catch (error) {
      fail(error instanceof Error ? '保存失败：' + error.message : '保存失败，请重试。')
    } finally { saving.current = false; setBusy(false) }
  }
  async function retryReward(reservationId: string) {
    setBusy(true)
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reservationId }) })
      const result = await response.json()
      setMessage(result.message)
      if (response.ok) setLoaded((data) => data && { ...data, outstanding: data.outstanding.filter((row) => row.id !== reservationId) })
    } catch { setMessage('补发请求失败，请重试。') } finally { setBusy(false) }
  }
  const config = loaded?.config
  const fieldClass = 'block min-h-10 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2'
  return <section className="mt-5 space-y-4" aria-label="年度活动配置">
    <h3 className="text-xl font-bold">《葡萄成熟时》年度活动配置</h3>
    {activity ? <Link className="underline" href={'/admin/activities/' + encodeURIComponent(activity.id) + '/annual-memoir-preview'}>打开只读预览</Link> : <p>保存后为关闭、未公开的草稿。</p>}
    {activity && loaded?.shareRewardTiming && <ShareRewardTiming activityId={activity.id} rewardAt={loaded.shareRewardTiming.rewardGrantAt || null} />}
    {activity && loaded?.shareRewardTiming && <TopicActivityRewardOperations activityId={activity.id} />}
    {message && <p tabIndex={-1} role={message === '年度活动已保存。' ? 'status' : 'alert'}>{message}</p>}
    {(!activity || config) && <fieldset disabled={busy} className="space-y-5" onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault() }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>活动年份<input className={fieldClass} name="memoirYear" type="number" min="2000" max="9999"
          value={config?.year ?? draftYear} readOnly={!!activity} onChange={(event) => setDraftYear(event.target.value)}
          aria-invalid={errorField === 'memoirYear' || undefined} /></label>
        <label>活动标题<input className={fieldClass} name="memoirTitle" maxLength={160} defaultValue={activity?.title ?? '《葡萄成熟时》'} /></label>
        <label>活动副标题<input className={fieldClass} name="memoirSubtitle" maxLength={300} defaultValue={activity?.subtitle ?? '私家E院 2026 年度回忆录'} /></label>
      </div>
      <ActivityImageUploader label="活动封面" initialUrl={savedCover} disabled={busy} onSelectionChange={setImage} />
      <label className="block">活动介绍<textarea className={fieldClass} name="memoirDescription" rows={4} defaultValue={activity?.description ?? ''} /></label>
      <div className="flex flex-wrap gap-4">
        <label><input name="memoirFeatured" type="checkbox" defaultChecked={activity?.isFeatured ?? false} /> 首页展示</label>
        <label><input name="memoirPlaza" type="checkbox" defaultChecked={activity?.pinToPlaza ?? false} /> 广场置顶</label>
        <label><input name="memoirCenter" type="checkbox" defaultChecked={config?.showInActivityCenter ?? true} /> 活动中心展示</label>
      </div>
      <h4 className="font-bold">时间设置（北京时间）</h4>
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.entries(memoirTimeFields).map(([key, label]) => <label key={key}>{label}
          <input className={fieldClass} type="datetime-local" name={key} step="1"
            aria-invalid={errorField === key || undefined}
            defaultValue={config ? toMemoirShanghaiInput(config[key as keyof Schedule]) : ''} />
        </label>)}
      </div>
      <p>年度统计范围：系统自动确定。统计开始为 {config?.year ?? draftYear} 年 1 月 1 日，统计截止为报告开放前一天。</p>
      {config && (config.statisticsLockedAt || loaded?.stats.reservations || loaded?.stats.reports || (config.enabled && activity?.status === 'PUBLISHED')) ? <p>已有活动的统计范围受保护。原范围：{toMemoirShanghaiInput(config.statisticsStartAt).replace('T', ' ')} 至 {toMemoirShanghaiInput(config.statisticsEndAt).replace('T', ' ')}（不含上界）。</p> : null}
      {config && config.previewAt !== config.reservationOpensAt && <label className="block">
        <input type="checkbox" name="confirmMergedStart" /> 确认新的合并时间。原预告 {toMemoirShanghaiInput(config.previewAt).replace('T', ' ')}，原预约 {toMemoirShanghaiInput(config.reservationOpensAt).replace('T', ' ')}。
      </label>}
      <h4 className="font-bold">预约奖励</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        <label><input type="checkbox" checked={pointsEnabled} onChange={(e) => setPointsEnabled(e.target.checked)} /> 发放预约挂号费</label>
        <label>预约挂号费<input className={fieldClass} name="memoirPoints" type="number" min="0" disabled={!pointsEnabled} defaultValue={config?.reservationPoints || 74} /></label>
        <label><input type="checkbox" checked={badgeEnabled} onChange={(e) => setBadgeEnabled(e.target.checked)} /> 发放预约勋章</label>
        <label>预约勋章<select className={fieldClass} name="reservationBadgeId" disabled={!badgeEnabled} defaultValue={config?.reservationBadgeId ?? ''}>
          <option value="">请选择</option>{badges.map((badge) => <option key={badge.id} value={badge.id}>{badge.name}</option>)}
        </select></label>
      </div>
      <label className="block font-bold">年度限定勋章<select className={fieldClass} name="annualBadgeId" defaultValue={config?.annualBadgeId ?? ''}>
        <option value="">请选择</option>{badges.map((badge) => <option key={badge.id} value={badge.id}>{badge.name}</option>)}
      </select></label>
      <div className="grid scroll-mt-24 gap-2 rounded border border-[var(--border)] p-4" aria-label="五平台分享奖励">
        <h4 className="font-bold">五平台分享奖励（挂号费）</h4>
        <p>填 0 可停用该平台任务。</p>
        {annualMemoirPlatforms.map(([key, label], i) => <label key={key}>{label}
          <input name={'points-' + key} className={fieldClass} type="number" min="0" defaultValue={loaded?.platformPoints[i] ?? 74} />
        </label>)}
      </div>
      {activity && <label className="block"><input type="checkbox" name="memoirEnabled" defaultChecked={config?.enabled ?? false} /> 启用年度活动（公开还需将活动发布）</label>}
      <button className="rounded bg-brand-700 px-4 py-2 font-bold text-white" type="button" onClick={(event) => {
        const fields = event.currentTarget.closest('fieldset')
        if (fields) void save(fields)
      }}>{busy ? '保存中…' : activity ? '保存年度活动' : '创建并保存年度活动草稿'}</button>
      {message && message !== '年度活动已保存。' && <p className="text-red-700">{message}</p>}
    </fieldset>}
    {loaded && <p>预约 {loaded.stats.reservations} 人 · 已发挂号费 {loaded.stats.points} · 预约勋章 {loaded.stats.medals} 人 · 通知 {loaded.stats.notified} 人 · 已生成报告 {loaded.stats.reports} 份 · 年度勋章 {loaded.stats.settled} 人</p>}
    {loaded?.outstanding.map((row) => <p key={row.id}>UID {row.user.uid} 有预约奖励待发 <button type="button" disabled={busy} onClick={() => void retryReward(row.id)}>补发未到账奖励</button></p>)}
  </section>
}

function ShareRewardTiming({ activityId, rewardAt }: { activityId: string; rewardAt: string | null }) {
  const time = rewardAt ? Date.parse(rewardAt) : Number.NaN
  const local = Number.isFinite(time) ? new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0, 16) : ''
  const [minute, setMinute] = useState(local)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  async function save() {
    if (saving || !minute) return
    setSaving(true); setMessage('')
    try {
      const response = await fetch('/api/admin/activities/' + encodeURIComponent(activityId) + '/annual-memoir', {
        method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shareRewardAt: minute }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.shareRewardAt) throw new Error(body?.message || '保存失败，请重试。')
      setMessage('分享奖励发放时间已保存。')
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败，请重试。') }
    finally { setSaving(false) }
  }
  return <section aria-label="分享奖励定时发放" className="space-y-2 rounded border border-[var(--border)] p-3">
    <h2 className="font-bold">分享奖励定时发放</h2>
    <p className="text-sm">北京时间 12 月 22 日统一发放。已到账的奖励和预约奖励不受影响。</p>
    <label className="block text-sm">发放时间（北京时间）<input type="datetime-local" min="2026-12-22T00:00" max="2026-12-22T23:59" step={60}
      className="block min-h-10 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2" value={minute} onChange={event => setMinute(event.target.value)} /></label>
    <button type="button" onClick={() => void save()} disabled={saving || !minute} className="rounded border border-[var(--border)] px-3 py-1.5 text-sm">
      {saving ? '保存中…' : '保存发放时间'}</button>
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>
}
