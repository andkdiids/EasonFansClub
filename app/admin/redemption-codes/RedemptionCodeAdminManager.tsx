'use client'

import { useCallback, useEffect, useState } from 'react'

type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ENDED'
type RewardType = 'BADGE' | 'POINTS' | 'BADGE_AND_POINTS'

type CampaignStats = { total: number; unused: number; redeemed: number; disabled?: number; records: number; failed?: number }

type Campaign = {
  id: string
  name: string
  description: string | null
  status: CampaignStatus
  startsAt: string
  endsAt: string
  rewardType: RewardType
  badgeId: string | null
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
  createdAt: string
  stats?: CampaignStats
}

type BadgeOption = { id: string; name: string; iconUrl: string | null }

type CodeRow = {
  id: string
  code: string
  status: 'UNUSED' | 'REDEEMED' | 'DISABLED'
  batchId: string
  remark: string | null
  reward: { badgeName: string | null; pointsAmount: number } | null
  createdAt: string
  redeemedAt: string | null
  redeemedByUserId: string | null
}

type RecordRow = {
  id: string
  code: string
  status: 'PENDING' | 'GRANTED' | 'FAILED'
  reward: { badgeName: string | null; pointsAmount: number } | null
  badgeGranted: boolean
  badgeAlreadyOwned: boolean
  pointsAmount: number
  errorMessage: string | null
  createdAt: string
  completedAt: string | null
  user: { uid: number; nickname: string } | null
}

type Draft = {
  name: string
  description: string
  status: CampaignStatus
  startsAt: string
  endsAt: string
  rewardType: RewardType
  badgeId: string
  pointsAmount: string
}

const STATUS_LABELS: Record<CampaignStatus, string> = { DRAFT: '草稿', ACTIVE: '进行中', PAUSED: '已暂停', ENDED: '已结束' }
const CODE_STATUS_LABELS: Record<CodeRow['status'], string> = { UNUSED: '未兑换', REDEEMED: '已兑换', DISABLED: '已停用' }

function toLocalInput(value?: string) {
  const date = value ? new Date(value) : new Date()
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatTime(value: string | null | undefined) {
  if (!value) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}

function emptyDraft(): Draft {
  const start = new Date()
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)
  return {
    name: '', description: '', status: 'DRAFT', startsAt: toLocalInput(start.toISOString()),
    endsAt: toLocalInput(end.toISOString()), rewardType: 'BADGE', badgeId: '', pointsAmount: '0',
  }
}

function draftFromCampaign(campaign: Campaign): Draft {
  return {
    name: campaign.name,
    description: campaign.description || '',
    status: campaign.status,
    startsAt: toLocalInput(campaign.startsAt),
    endsAt: toLocalInput(campaign.endsAt),
    rewardType: campaign.rewardType,
    badgeId: campaign.badgeId || '',
    pointsAmount: String(campaign.pointsAmount || 0),
  }
}

function rewardLabel(reward: { badgeName: string | null; pointsAmount: number } | null) {
  if (!reward) return '奖品'
  const parts: string[] = []
  if (reward.badgeName) parts.push(`勋章「${reward.badgeName}」`)
  if (reward.pointsAmount > 0) parts.push(`${reward.pointsAmount} 挂号费`)
  return parts.join(' + ') || '奖品'
}

export function RedemptionCodeAdminManager() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Campaign | null>(null)
  const [badges, setBadges] = useState<BadgeOption[]>([])
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const [quantity, setQuantity] = useState('50')
  const [remark, setRemark] = useState('')
  const [generating, setGenerating] = useState(false)
  const [lastBatch, setLastBatch] = useState<{ batchId: string; quantity: number } | null>(null)

  const [tab, setTab] = useState<'codes' | 'records'>('codes')
  const [codeStatus, setCodeStatus] = useState<'ALL' | CodeRow['status']>('ALL')
  const [reveal, setReveal] = useState(false)
  const [codePage, setCodePage] = useState(1)
  const [codeData, setCodeData] = useState<{ total: number; page: number; totalPages: number; codes: CodeRow[] } | null>(null)
  const [recordPage, setRecordPage] = useState(1)
  const [recordData, setRecordData] = useState<{ total: number; page: number; totalPages: number; records: RecordRow[] } | null>(null)
  const [tableLoading, setTableLoading] = useState(false)

  const loadCampaigns = useCallback(async (preferredId?: string | null) => {
    const response = await fetch('/api/admin/redemption-codes', { cache: 'no-store' })
    const data = await response.json().catch(() => null) as { campaigns?: Campaign[]; message?: string } | null
    if (!response.ok) {
      setError(data?.message || '活动列表加载失败')
      return
    }
    const list = data?.campaigns || []
    setCampaigns(list)
    const nextId = preferredId ?? selectedId ?? list[0]?.id ?? null
    setSelectedId(nextId)
  }, [selectedId])

  useEffect(() => {
    void (async () => {
      try {
        const [badgeResponse] = await Promise.all([
          fetch('/api/admin/redemption-codes/badges', { cache: 'no-store' }),
          loadCampaigns(null),
        ])
        const badgeData = await badgeResponse.json().catch(() => null) as { badges?: BadgeOption[] } | null
        setBadges(badgeData?.badges || [])
      } finally {
        setLoading(false)
      }
    })()
  }, [loadCampaigns])

  const loadDetail = useCallback(async (campaignId: string) => {
    const response = await fetch(`/api/admin/redemption-codes/${campaignId}`, { cache: 'no-store' })
    const data = await response.json().catch(() => null) as { campaign?: Campaign; message?: string } | null
    if (!response.ok || !data?.campaign) {
      setError(data?.message || '活动详情加载失败')
      return
    }
    setDetail(data.campaign)
    setDraft(draftFromCampaign(data.campaign))
  }, [])

  useEffect(() => {
    if (!selectedId) { setDetail(null); return }
    setCreating(false)
    setLastBatch(null)
    setCodePage(1)
    setRecordPage(1)
    setTableLoading(true)
    void loadDetail(selectedId).finally(() => setTableLoading(false))
  }, [selectedId, loadDetail])

  const loadCodes = useCallback(async (campaignId: string) => {
    setTableLoading(true)
    try {
      const params = new URLSearchParams({ page: String(codePage) })
      if (codeStatus !== 'ALL') params.set('status', codeStatus)
      if (reveal) params.set('reveal', '1')
      const response = await fetch(`/api/admin/redemption-codes/${campaignId}/codes?${params}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (response.ok) setCodeData(data)
      else setError((data as { message?: string } | null)?.message || '兑换码加载失败')
    } finally {
      setTableLoading(false)
    }
  }, [codePage, codeStatus, reveal])

  const loadRecords = useCallback(async (campaignId: string) => {
    setTableLoading(true)
    try {
      const response = await fetch(`/api/admin/redemption-codes/${campaignId}/records?page=${recordPage}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (response.ok) setRecordData(data)
      else setError((data as { message?: string } | null)?.message || '兑换记录加载失败')
    } finally {
      setTableLoading(false)
    }
  }, [recordPage])

  useEffect(() => {
    if (!selectedId) return
    if (tab === 'codes') void loadCodes(selectedId)
    else void loadRecords(selectedId)
  }, [selectedId, tab, loadCodes, loadRecords, lastBatch])

  function startCreate() {
    setCreating(true)
    setSelectedId(null)
    setDetail(null)
    setDraft(emptyDraft())
    setNotice('')
    setError('')
    setCodeData(null)
    setRecordData(null)
  }

  async function saveCampaign() {
    if (saving) return
    setSaving(true)
    setNotice('')
    setError('')
    if (!draft.startsAt || !draft.endsAt) { setError('请填写活动开始与截止时间'); setSaving(false); return }
    const payload = {
      name: draft.name,
      description: draft.description,
      status: draft.status,
      startsAt: new Date(draft.startsAt).toISOString(),
      endsAt: new Date(draft.endsAt).toISOString(),
      rewardType: draft.rewardType,
      badgeId: draft.rewardType === 'POINTS' ? null : draft.badgeId,
      pointsAmount: draft.rewardType === 'BADGE' ? 0 : Number(draft.pointsAmount || 0),
    }
    try {
      const response = await fetch(creating ? '/api/admin/redemption-codes' : `/api/admin/redemption-codes/${detail?.id}`, {
        method: creating ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => null) as { campaign?: Campaign; message?: string } | null
      if (!response.ok || !data?.campaign) {
        setError(data?.message || '保存失败')
        return
      }
      setNotice(creating ? '活动已创建' : '活动已保存')
      setCreating(false)
      setSelectedId(data.campaign.id)
      await loadCampaigns(data.campaign.id)
      await loadDetail(data.campaign.id)
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(status: CampaignStatus) {
    if (!detail) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/admin/redemption-codes/${detail.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const data = await response.json().catch(() => null) as { campaign?: Campaign; message?: string } | null
      if (!response.ok || !data?.campaign) { setError(data?.message || '状态更新失败'); return }
      setNotice(`活动已${STATUS_LABELS[status] === '进行中' ? '启用' : STATUS_LABELS[status] === '已暂停' ? '暂停' : '结束'}`)
      setDetail(data.campaign)
      setDraft(draftFromCampaign(data.campaign))
      await loadCampaigns(data.campaign.id)
    } finally {
      setSaving(false)
    }
  }

  async function generate() {
    if (!detail || generating) return
    const count = Number(quantity)
    if (!Number.isSafeInteger(count) || count < 1 || count > 1000) { setError('生成数量需在 1 到 1000 之间'); return }
    setGenerating(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch(`/api/admin/redemption-codes/${detail.id}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: count, remark }),
      })
      const data = await response.json().catch(() => null) as { batchId?: string; quantity?: number; message?: string } | null
      if (!response.ok || !data?.batchId) { setError(data?.message || '生成失败'); return }
      setLastBatch({ batchId: data.batchId, quantity: data.quantity || count })
      setNotice(`已生成 ${data.quantity || count} 个兑换码`)
      setRemark('')
      setCodePage(1)
      await Promise.all([loadCampaigns(detail.id), loadDetail(detail.id), loadCodes(detail.id)])
    } finally {
      setGenerating(false)
    }
  }

  if (loading) return <section className="border border-sky-100 bg-white/80 p-10 text-center font-bold text-slate-500">正在加载兑换码活动…</section>

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <section className="min-w-0 border border-sky-100 bg-white/90 p-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-black text-brand-950">活动列表</h2>
          <button type="button" onClick={startCreate} className="min-h-9 bg-brand-950 px-3 text-xs font-black text-white">新建活动</button>
        </div>
        <ul className="mt-3 grid list-none gap-2 p-0">
          {campaigns.map((campaign) => (
            <li key={campaign.id}>
              <button
                type="button"
                onClick={() => { setSelectedId(campaign.id); setNotice(''); setError('') }}
                className={`w-full border px-3 py-2 text-left ${selectedId === campaign.id ? 'border-brand-950 bg-brand-50' : 'border-slate-200 bg-white'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-black text-brand-950">{campaign.name}</span>
                  <span className="shrink-0 text-[11px] font-black text-slate-500">{STATUS_LABELS[campaign.status]}</span>
                </div>
                <p className="mt-1 text-[11px] font-bold text-slate-500">共 {campaign.stats?.total ?? 0} · 未兑 {campaign.stats?.unused ?? 0} · 已兑 {campaign.stats?.redeemed ?? 0}</p>
              </button>
            </li>
          ))}
          {!campaigns.length ? <li className="px-2 py-4 text-sm font-bold text-slate-500">还没有活动，点击「新建活动」开始。</li> : null}
        </ul>
      </section>

      <section className="min-w-0 space-y-4">
        {error ? <p className="border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-bold text-rose-700" role="alert">{error}</p> : null}
        {notice ? <p className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-700">{notice}</p> : null}

        <div className="border border-sky-100 bg-white/90 p-4 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-black text-brand-950">{creating ? '新建活动' : detail ? `编辑：${detail.name}` : '活动配置'}</h2>
            {detail ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { void changeStatus('ACTIVE') }} disabled={saving || detail.status === 'ACTIVE'} className="min-h-9 border border-emerald-600 px-3 text-xs font-black text-emerald-700 disabled:opacity-40">启用</button>
                <button type="button" onClick={() => { void changeStatus('PAUSED') }} disabled={saving || detail.status === 'PAUSED'} className="min-h-9 border border-amber-600 px-3 text-xs font-black text-amber-700 disabled:opacity-40">暂停</button>
                <button type="button" onClick={() => { void changeStatus('ENDED') }} disabled={saving || detail.status === 'ENDED'} className="min-h-9 border border-slate-500 px-3 text-xs font-black text-slate-600 disabled:opacity-40">结束</button>
              </div>
            ) : null}
          </div>

          {!creating && !detail ? (
            <p className="mt-4 text-sm font-bold text-slate-500">从左侧选择活动，或新建一个活动。</p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-black text-slate-600">活动名称
                <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={120} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900" />
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600">状态
                <select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as CampaignStatus })} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900">
                  {(Object.keys(STATUS_LABELS) as CampaignStatus[]).map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600 sm:col-span-2">活动描述
                <textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} maxLength={1000} rows={2} className="border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900" />
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600">开始时间
                <input type="datetime-local" value={draft.startsAt} onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900" />
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600">截止时间
                <input type="datetime-local" value={draft.endsAt} onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900" />
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600">奖品类型
                <select value={draft.rewardType} onChange={(event) => setDraft({ ...draft, rewardType: event.target.value as RewardType })} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900">
                  <option value="BADGE">指定勋章</option>
                  <option value="POINTS">挂号费</option>
                  <option value="BADGE_AND_POINTS">勋章 + 挂号费</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600">挂号费金额
                <input type="number" min={0} max={1000000} value={draft.pointsAmount} onChange={(event) => setDraft({ ...draft, pointsAmount: event.target.value })} disabled={draft.rewardType === 'BADGE'} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900 disabled:bg-slate-100" />
              </label>
              <label className="grid gap-1 text-xs font-black text-slate-600 sm:col-span-2">指定勋章
                <select value={draft.badgeId} onChange={(event) => setDraft({ ...draft, badgeId: event.target.value })} disabled={draft.rewardType === 'POINTS'} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900 disabled:bg-slate-100">
                  <option value="">请选择勋章</option>
                  {badges.map((badge) => <option key={badge.id} value={badge.id}>{badge.name}</option>)}
                </select>
              </label>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => { void saveCampaign() }} disabled={saving} className="min-h-10 bg-brand-950 px-4 text-sm font-black text-white disabled:opacity-50">{saving ? '保存中…' : creating ? '创建活动' : '保存修改'}</button>
                {creating ? <button type="button" onClick={() => { setCreating(false); setDraft(detail ? draftFromCampaign(detail) : emptyDraft()) }} className="min-h-10 border border-slate-300 px-4 text-sm font-black text-slate-600">取消</button> : null}
              </div>
              <p className="sm:col-span-2 text-xs font-bold leading-5 text-slate-500">修改奖品配置只影响之后生成的新兑换码；已生成兑换码使用生成时固定的奖品快照。</p>
            </div>
          )}
        </div>

        {detail ? (
          <>
            <div className="border border-sky-100 bg-white/90 p-4 shadow-sm sm:p-6">
              <h2 className="text-lg font-black text-brand-950">批量生成</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)_auto] sm:items-end">
                <label className="grid gap-1 text-xs font-black text-slate-600">生成数量
                  <input type="number" min={1} max={1000} value={quantity} onChange={(event) => setQuantity(event.target.value)} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900" />
                </label>
                <label className="grid gap-1 text-xs font-black text-slate-600">备注（写入导出表）
                  <input value={remark} onChange={(event) => setRemark(event.target.value)} maxLength={500} className="min-h-10 border border-slate-300 px-3 text-sm font-bold text-slate-900" />
                </label>
                <button type="button" onClick={() => { void generate() }} disabled={generating} className="min-h-10 bg-brand-950 px-4 text-sm font-black text-white disabled:opacity-50">{generating ? '生成中…' : '生成兑换码'}</button>
              </div>
              {lastBatch ? <p className="mt-2 text-xs font-bold text-slate-500">最近批次：{lastBatch.batchId}（{lastBatch.quantity} 个）</p> : null}
            </div>

            <div className="border border-sky-100 bg-white/90 p-4 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex gap-2">
                  <button type="button" onClick={() => setTab('codes')} className={`min-h-9 px-3 text-sm font-black ${tab === 'codes' ? 'bg-brand-950 text-white' : 'border border-slate-300 text-slate-600'}`}>兑换码</button>
                  <button type="button" onClick={() => setTab('records')} className={`min-h-9 px-3 text-sm font-black ${tab === 'records' ? 'bg-brand-950 text-white' : 'border border-slate-300 text-slate-600'}`}>兑换记录</button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a href={`/api/admin/redemption-codes/${detail.id}/export?filter=all`} className="min-h-9 border border-slate-300 px-3 text-xs font-black leading-9 text-slate-700">导出全部</a>
                  <a href={`/api/admin/redemption-codes/${detail.id}/export?filter=unused`} className="min-h-9 border border-slate-300 px-3 text-xs font-black leading-9 text-slate-700">未兑换</a>
                  <a href={`/api/admin/redemption-codes/${detail.id}/export?filter=redeemed`} className="min-h-9 border border-slate-300 px-3 text-xs font-black leading-9 text-slate-700">已兑换</a>
                </div>
              </div>

              {tab === 'codes' ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {(['ALL', 'UNUSED', 'REDEEMED', 'DISABLED'] as const).map((value) => (
                      <button key={value} type="button" onClick={() => { setCodeStatus(value); setCodePage(1) }} className={`min-h-8 border px-2 text-xs font-black ${codeStatus === value ? 'border-brand-950 bg-brand-950 text-white' : 'border-slate-300 text-slate-600'}`}>{value === 'ALL' ? '全部' : CODE_STATUS_LABELS[value]}</button>
                    ))}
                    <label className="ml-auto flex items-center gap-1 text-xs font-bold text-slate-600"><input type="checkbox" checked={reveal} onChange={(event) => { setReveal(event.target.checked); setCodePage(1) }} />显示完整兑换码</label>
                  </div>
                  {tableLoading ? <p className="mt-3 text-sm font-bold text-slate-500">加载中…</p> : null}
                  {codeData?.codes.length ? (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                        <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-2 pr-3">兑换码</th><th className="py-2 pr-3">状态</th><th className="py-2 pr-3">奖品</th><th className="py-2 pr-3">创建时间</th><th className="py-2">兑换时间</th></tr></thead>
                        <tbody>
                          {codeData.codes.map((code) => (
                            <tr key={code.id} className="border-b border-slate-100 font-bold text-slate-700">
                              <td className="py-2 pr-3 font-mono">{code.code}</td>
                              <td className="py-2 pr-3">{CODE_STATUS_LABELS[code.status]}</td>
                              <td className="py-2 pr-3">{rewardLabel(code.reward)}</td>
                              <td className="py-2 pr-3">{formatTime(code.createdAt)}</td>
                              <td className="py-2">{formatTime(code.redeemedAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (!tableLoading ? <p className="mt-3 text-sm font-bold text-slate-500">暂无兑换码。</p> : null)}
                  {codeData && codeData.totalPages > 1 ? (
                    <div className="mt-3 flex items-center justify-between text-xs font-bold text-slate-600">
                      <button type="button" disabled={codePage <= 1} onClick={() => setCodePage((page) => Math.max(1, page - 1))} className="min-h-8 border border-slate-300 px-3 disabled:opacity-40">上一页</button>
                      <span>{codeData.page} / {codeData.totalPages}（共 {codeData.total}）</span>
                      <button type="button" disabled={codePage >= codeData.totalPages} onClick={() => setCodePage((page) => page + 1)} className="min-h-8 border border-slate-300 px-3 disabled:opacity-40">下一页</button>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  {tableLoading ? <p className="mt-3 text-sm font-bold text-slate-500">加载中…</p> : null}
                  {recordData?.records.length ? (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                        <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-2 pr-3">兑换码</th><th className="py-2 pr-3">用户</th><th className="py-2 pr-3">奖品</th><th className="py-2 pr-3">状态</th><th className="py-2">时间</th></tr></thead>
                        <tbody>
                          {recordData.records.map((record) => (
                            <tr key={record.id} className="border-b border-slate-100 font-bold text-slate-700">
                              <td className="py-2 pr-3 font-mono">{record.code}</td>
                              <td className="py-2 pr-3">{record.user ? `UID ${record.user.uid} ${record.user.nickname}` : '—'}</td>
                              <td className="py-2 pr-3">{rewardLabel(record.reward)}</td>
                              <td className="py-2 pr-3">{record.status === 'GRANTED' ? '已发放' : record.status === 'FAILED' ? '失败' : '发放中'}</td>
                              <td className="py-2">{formatTime(record.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (!tableLoading ? <p className="mt-3 text-sm font-bold text-slate-500">暂无兑换记录。</p> : null)}
                  {recordData && recordData.totalPages > 1 ? (
                    <div className="mt-3 flex items-center justify-between text-xs font-bold text-slate-600">
                      <button type="button" disabled={recordPage <= 1} onClick={() => setRecordPage((page) => Math.max(1, page - 1))} className="min-h-8 border border-slate-300 px-3 disabled:opacity-40">上一页</button>
                      <span>{recordData.page} / {recordData.totalPages}（共 {recordData.total}）</span>
                      <button type="button" disabled={recordPage >= recordData.totalPages} onClick={() => setRecordPage((page) => page + 1)} className="min-h-8 border border-slate-300 px-3 disabled:opacity-40">下一页</button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </>
        ) : null}
      </section>
    </div>
  )
}
