'use client'

import { useEffect, useRef, useState } from 'react'
import { OfficialFrameBackfillControls } from './OfficialFrameBackfillControls'
import { officialFrameOfferSchema, type OfficialFrameCondition, type OfficialFrameOffer } from '@/lib/official-frame-offer'

export const officialFrameModeChoices: Record<OfficialFrameOffer['mode'], string> = {
  FREE: '免费领取', POINTS: '挂号费兑换', CONDITIONAL_CLAIM: '达标后领取', CONDITIONAL_AUTO: '达标后自动发放',
  ADMIN: '仅管理后台发放', ACTIVITY: '活动奖励', REDEMPTION_CODE: '兑换码',
}
const kinds: Record<OfficialFrameCondition['kind'], string> = {
  ANNUAL_MEMOIR_SHARE_APPROVED: '年度报告分享审核通过',
  CHECKIN_DATE: '指定日期正式挂号', CHECKIN_TOTAL: '累计挂号', CHECKIN_STREAK: '连续挂号',
  PRESCRIPTION: '领取处方', POST: '发布有效帖子', COMMENT: '获得有效回复记账', DAILY_ALL_TASKS: '完成核心日常',
  GAME: '完成指定游戏', BADGE: '获得勋章', ACTIVITY: '完成活动', MEMOIR: '完成年度报告',
}
const empty: OfficialFrameOffer = { mode: 'ADMIN', rotation: 'ALL', visible: false, enabled: false, eligibility: {}, claims: {}, conditions: [] }
const conditional = (mode: OfficialFrameOffer['mode']) => mode === 'CONDITIONAL_CLAIM' || mode === 'CONDITIONAL_AUTO'
const control = 'min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 dark:border-slate-700 dark:bg-slate-950'
const shanghaiInput = (date?: string) => date ? new Date(Date.parse(date) + 28_800_000).toISOString().slice(0, 16) : ''
const defaultCondition = (kind: OfficialFrameCondition['kind']): OfficialFrameCondition => {
  switch (kind) {
    case 'CHECKIN_DATE': return { kind, date: '' }
    case 'GAME': return { kind, game: '', count: 1 }
    case 'BADGE': case 'ACTIVITY': case 'ANNUAL_MEMOIR_SHARE_APPROVED': return { kind, id: '' }
    case 'MEMOIR': return { kind, year: new Date().getFullYear() }
    default: return { kind, count: 1 }
  }
}

type Diagnostics = {
  totalAutomaticGrants: number
  lastGrantedAt: string | null
  recentScan: { checkedAt: string; scanned: number; eligible: number; granted: number; failures: number; failureCode: string | null } | null
}
const scanTime = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })

type RuleOption = { id: string; name: string }
type RuleOptions = { badges: RuleOption[]; activities: RuleOption[]; annualActivities: RuleOption[]; games: RuleOption[] }
const emptyOptions: RuleOptions = { badges: [], activities: [], annualActivities: [], games: [] }

function RuleSelect({ label, value, options, onChange }: { label: string; value: string; options: RuleOption[]; onChange: (value: string) => void }) {
  return <select aria-label={label} className={control + ' min-w-0 max-w-full'} value={value} onChange={event => onChange(event.target.value)}>
    <option value="">请选择{label}</option>
    {value && !options.some(item => item.id === value) ? <option value={value}>已保存的选项（当前列表未显示）</option> : null}
    {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select>
}

export function OfficialFrameOfferEditor({ frameId, name, onClose, onSaved }: { frameId: string; name: string; onClose: () => void; onSaved?: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const inFlight = useRef(false)
  const [draft, setDraft] = useState<OfficialFrameOffer | null>(null)
  const [savedOffer, setSavedOffer] = useState<string | null>(null)
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null)
  const [options, setOptions] = useState(emptyOptions)
  const [filter, setFilter] = useState('')
  const [filterError, setFilterError] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const endpoint = '/api/admin/avatar-frames/' + encodeURIComponent(frameId) + '/official-offer'
  useEffect(() => { box.current?.showModal() }, [])
  useEffect(() => {
    const stop = new AbortController()
    fetch(endpoint, { cache: 'no-store', signal: stop.signal })
      .then(async res => {
        if (!res.ok) throw new Error('无法编辑该头像框的官方发放规则。')
        const body = await res.json() as { offer: unknown; options?: RuleOptions; diagnostics?: Diagnostics | null }
        if (body.options) setOptions({ ...emptyOptions, ...body.options })
        setDiagnostics(body.diagnostics ?? null)
        if (body.offer === null) { setDraft(empty); return }
        const parsed = officialFrameOfferSchema.safeParse(body.offer)
        if (!parsed.success) throw new Error('已保存的规则不兼容，未覆盖。')
        setDraft(parsed.data)
        setSavedOffer(JSON.stringify(parsed.data))
      })
      .catch((err: unknown) => { if (!stop.signal.aborted) setError(err instanceof Error ? err.message : '读取失败。') })
    return () => stop.abort()
  }, [endpoint])
  useEffect(() => {
    if (!filter.trim()) return
    const stop = new AbortController()
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams({ search: filter.trim() })
      void fetch(endpoint + '?' + query, { cache: 'no-store', signal: stop.signal }).then(async response => {
        if (!response.ok) throw new Error('OPTIONS_UNAVAILABLE')
        const body = await response.json() as { options?: RuleOptions }
        if (body.options && !stop.signal.aborted) setOptions(previous => {
          const next = body.options!
          const merge = (found: RuleOption[], before: RuleOption[]) => [...new Map([...found, ...before].map(item => [item.id, item])).values()].slice(0, 400)
          return { badges: merge(next.badges, previous.badges), activities: merge(next.activities, previous.activities), annualActivities: merge(next.annualActivities ?? [], previous.annualActivities ?? []), games: next.games }
        })
      }).catch(() => { if (!stop.signal.aborted) setFilterError(true) })
    }, 250)
    return () => { window.clearTimeout(timer); stop.abort() }
  }, [endpoint, filter])
  function updateCondition(index: number, next: OfficialFrameCondition) {
    setDraft(old => old ? { ...old, conditions: old.conditions.map((item, i) => i === index ? next : item) } : old)
  }
  async function save() {
    if (!draft || inFlight.current) return
    const parsed = officialFrameOfferSchema.safeParse(draft)
    if (!parsed.success) { setError('请检查条件、挂号费和时间。规则不能重复，结束须晚于开始。'); return }
    inFlight.current = true
    setSaving(true); setError(''); setStatus('')
    try {
      const response = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: string } | null
        throw new Error(body?.code === 'INVALID_ANNUAL_SHARE_ACTIVITY' ? '请选择已正式开放的年度报告活动。' : '保存失败，规则没有确认生效。')
      }
      setDraft(parsed.data)
      setSavedOffer(JSON.stringify(parsed.data))
      setStatus('已保存')
      onSaved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败。')
    } finally { inFlight.current = false; setSaving(false) }
  }
  return <dialog ref={box} aria-labelledby="official-frame-offer-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}
    className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-slate-100 sm:p-6">
    <div className="flex items-center justify-between gap-2">
      <h2 id="official-frame-offer-title" className="text-lg font-bold">官方发放规则 · {name}</h2>
      <button type="button" disabled={saving} onClick={onClose} aria-label="关闭" className={control}>×</button>
    </div>
    {error ? <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    {!draft && !error ? <p className="mt-3" role="status">读取规则中…</p> : null}
    {draft ? <form onSubmit={event => { event.preventDefault(); void save() }} className="mt-4 space-y-4 text-sm">
      <label className="grid gap-1">获得方式
        <select value={draft.mode} className={control} onChange={event => {
          const mode = event.target.value as OfficialFrameOffer['mode']
          const { points: oldPrice, ...rest } = draft
          setDraft({ ...rest, mode, conditions: conditional(mode) ? (draft.conditions.length ? draft.conditions : [defaultCondition('CHECKIN_DATE')]) : [],
            ...(mode === 'POINTS' ? { points: oldPrice || 1 } : {}) })
        }}>{Object.entries(officialFrameModeChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      </label>
      <div className="flex flex-wrap gap-4">
        <label><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /> 启用发放</label>
        <label><input type="checkbox" checked={draft.visible} onChange={event => setDraft({ ...draft, visible: event.target.checked })} /> 在头像框商店展示</label>
      </div>
      {draft.mode === 'CONDITIONAL_AUTO' && diagnostics ? <section className="space-y-1 rounded-xl border border-slate-200 p-3 dark:border-slate-700" aria-label="自动发放诊断">
        <h3 className="font-bold">自动发放诊断</h3>
        <p>累计自动发放 {diagnostics.totalAutomaticGrants} 次{diagnostics.lastGrantedAt ? ' · 最近发放：' + scanTime(diagnostics.lastGrantedAt) : ''}</p>
        {diagnostics.recentScan ? <>
          <p>最近补偿批次：{scanTime(diagnostics.recentScan.checkedAt)}（北京时间）</p>
          <p>检查 {diagnostics.recentScan.scanned} 人 · 确认达标 {diagnostics.recentScan.eligible} 人 · 本批发放 {diagnostics.recentScan.granted} 人 · 失败待重试 {diagnostics.recentScan.failures} 人</p>
          {diagnostics.recentScan.failureCode ? <p>部分资格查询或发放未成功，后续补偿批次会重试。</p> : null}
          <p className="text-xs text-slate-500">本批结果不是全站历史统计。</p>
        </> : <p>暂无补偿批次结果。</p>}
      </section> : null}
      {draft.mode === 'CONDITIONAL_AUTO' ? <OfficialFrameBackfillControls endpoint={endpoint}
        disabled={saving || !draft.enabled || JSON.stringify(draft) !== savedOffer} /> : null}
      {draft.mode === 'POINTS' ? <label className="grid gap-1">所需挂号费
        <input className={control} type="number" min="1" max="1000000" value={draft.points} onChange={event => setDraft({ ...draft, points: event.target.valueAsNumber || 0 })} />
      </label> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {(['eligibility', 'claims'] as const).map(kind => <fieldset key={kind} className="grid gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <legend>{kind === 'eligibility' ? '行为统计时间' : '领取与发放时间'}（北京时间）</legend>
          {(['from', 'until'] as const).map(part => <label key={part} className="grid gap-1">{part === 'from' ? '开始' : '结束'}
            <input className={control} type="datetime-local" value={shanghaiInput(draft[kind][part])} onChange={event => {
              const value = event.target.value
              const window = { ...draft[kind], [part]: value ? value + ':00+08:00' : undefined }
              setDraft({ ...draft, [kind]: window })
            }} />
          </label>)}
        </fieldset>)}
      </div>
      {conditional(draft.mode) ? <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <legend>达标条件</legend>
        <label className="flex flex-wrap items-center gap-2">组合
          <select className={control} value={draft.rotation} onChange={event => setDraft({ ...draft, rotation: event.target.value as 'ALL' | 'ANY' })}>
            <option value="ALL">满足全部</option><option value="ANY">满足任一</option>
          </select>
        </label>
        {draft.conditions.some(rule => rule.kind === 'BADGE' || rule.kind === 'ACTIVITY' || rule.kind === 'ANNUAL_MEMOIR_SHARE_APPROVED') ? <label className="grid gap-1">
          按名称查找勋章或活动
          <input className={control} value={filter} maxLength={80} onChange={event => { setFilter(event.target.value); setFilterError(false) }} />
          {filterError ? <span role="alert">查找失败，已保留当前选项。</span> : null}
        </label> : null}
        {draft.conditions.map((rule, index) => <div key={index} className="flex flex-wrap items-center gap-2">
          <select aria-label={'条件 ' + (index + 1)} value={rule.kind} className={control}
            onChange={event => updateCondition(index, defaultCondition(event.target.value as OfficialFrameCondition['kind']))}>
            {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {'date' in rule ? <input className={control} type="date" aria-label="挂号日期" value={rule.date}
            onChange={event => updateCondition(index, { ...rule, date: event.target.value })} /> : null}
          {'id' in rule ? <RuleSelect label={rule.kind === 'BADGE' ? '勋章' : '活动'} value={rule.id}
            options={rule.kind === 'BADGE' ? options.badges : rule.kind === 'ANNUAL_MEMOIR_SHARE_APPROVED' ? options.annualActivities : options.activities}
            onChange={id => updateCondition(index, { ...rule, id })} /> : null}
          {'game' in rule ? <RuleSelect label="游戏" value={rule.game} options={options.games}
            onChange={game => updateCondition(index, { ...rule, game })} /> : null}
          {'count' in rule ? <input className={control + ' w-20'} type="number" min="1" max="3650" aria-label="达标次数" value={rule.count}
            onChange={event => updateCondition(index, { ...rule, count: event.target.valueAsNumber || 0 })} /> : null}
          {'year' in rule ? <input className={control + ' w-24'} type="number" min="2020" max="2100" aria-label="年度" value={rule.year}
            onChange={event => updateCondition(index, { ...rule, year: event.target.valueAsNumber || 0 })} /> : null}
          <button className="px-2 py-1 text-red-700 dark:text-red-300" type="button"
            onClick={() => setDraft({ ...draft, conditions: draft.conditions.filter((_, i) => index !== i) })}>移除</button>
        </div>)}
        <button type="button" className={control} disabled={draft.conditions.length >= 8}
          onClick={() => setDraft({ ...draft, conditions: [...draft.conditions, defaultCondition('CHECKIN_DATE')] })}>添加条件</button>
      </fieldset> : null}
      {draft.mode === 'ACTIVITY' ? <p className="text-slate-500">到<a className="underline" href="/admin/activities">活动管理</a>关联活动奖励；在这里保存不会自行创建活动。</p> : null}
      {draft.mode === 'REDEMPTION_CODE' ? <p className="text-slate-500">到<a className="underline" href="/admin/redemption-codes">兑换码管理</a>选择「官方头像框」奖品并生成兑换码。</p> : null}
      <p className="text-slate-500">佩戴有效期由头像框定义决定，与这里的领取时间分开。</p>
      <div className="flex items-center gap-3">
        <button disabled={saving} type="submit" className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50">{saving ? '保存中…' : '保存规则'}</button>
        <span role="status">{status}</span>
      </div>
    </form> : null}
  </dialog>
}
