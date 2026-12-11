'use client'

import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ShunPackCode, ShunPackConfig } from '@/lib/shun-pack-rules'

const endpoint = '/api/admin/shun-master/pack'
type CatalogItem = { code: ShunPackCode; name: string; exclusive: boolean }
type State = { settings: ShunPackConfig; revision: string; active: boolean; catalog: CatalogItem[] }
type Receipt = { id: string; price: number; total: number; createdAt: string; awards: { code: string; name: string; quantity: number }[] }
type Dated = { id: string; createdAt: string }
type EscrowEvent = { id: string; challengeId: string; kind: 'HOLD' | 'RELEASE' | 'SETTLE';
  stake: number; netDelta: number; createdAt: string; availableBefore: number; availableAfter: number;
  heldBefore: number; heldAfter: number }
const escrowLabels = { HOLD: '冻结', RELEASE: '退还冻结', SETTLE: '结算与释放' } as const

type Audit = { uid: number; escrow: EscrowEvent[]; quota: { weekKey: string; purchased: number; remaining: number; weeklyLimit: number }; receipts: Receipt[]; inventory: { code: string; available: number; pending: number }[];
  challenges: (Dated & { kind: ShunPackCode; status: string; delta: number | null })[];
  defenses: (Dated & { delta: number })[]; ledger: (Dated & { points: number; reason: string | null })[] }

function date(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

export function ShunPackAdmin({ canInspect }: { canInspect: boolean }) {
  const [state, setState] = useState<State>()
  const [uid, setUid] = useState('')
  const [audit, setAudit] = useState<Audit>()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [reload, setReload] = useState(0)
  const pending = useRef(false)

  useEffect(() => {
    const abort = new AbortController()
    fetch(endpoint, { cache: 'no-store', signal: abort.signal }).then(async res => {
      if (!res.ok) throw new Error('NO_CONFIG')
      const body = await res.json() as State
      if (!abort.signal.aborted) { setState(body); setFeedback('') }
    }).catch(() => { if (!abort.signal.aborted) setFeedback('无法读取道具包配置。') })
    return () => abort.abort()
  }, [reload])

  function edit(patch: Partial<ShunPackConfig>) {
    setState(previous => previous ? { ...previous, settings: { ...previous.settings, ...patch } } : previous)
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !state) return
    pending.current = true
    setBusy(true)
    setFeedback('')
    try {
      const response = await fetch(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: state.revision, settings: state.settings }) })
      if (response.status === 409) { setFeedback('配置已被其他操作更新，请重新加载后再保存。'); return }
      if (!response.ok) { setFeedback('未保存。请检查价格、道具数量和掉落权重。'); return }
      const body = await response.json() as Omit<State, 'catalog'>
      setState({ ...body, catalog: state.catalog })
      setFeedback('配置已保存。已完成的购买记录不受影响。')
    } catch { setFeedback('暂时无法确认保存结果，请重新加载配置。') }
    finally { pending.current = false; setBusy(false) }
  }

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !/^\d{1,10}$/.test(uid.trim())) return
    pending.current = true
    setAudit(undefined)
    setFeedback('')
    setBusy(true)
    try {
      const response = await fetch(endpoint + '?uid=' + encodeURIComponent(uid.trim()), { cache: 'no-store' })
      if (!response.ok) { setFeedback(response.status === 404 ? '未找到该 UID。' : '无法读取该账号的道具包记录。'); return }
      const data = await response.json() as { account: Audit }
      setAudit(data.account)
    } catch { setFeedback('无法读取该账号的道具包记录。') }
    finally { pending.current = false; setBusy(false) }
  }

  const config = state?.settings
  const weights = config ? Object.values(config.weights).reduce((sum, weight) => sum + weight, 0) : 0
  const guarantees = config ? Object.values(config.guaranteed).reduce((sum, quantity) => sum + (quantity ?? 0), 0) : 0
  const items = new Map(state?.catalog.map(item => [item.code, item.name]))
  return <section className="mx-auto my-6 max-w-6xl space-y-4 rounded-lg border p-4" aria-label="顺手随机道具包管理">
    <h2 className="text-lg font-semibold">顺手随机道具包</h2>
    {feedback && <p role="status">{feedback}</p>}
    <button type="button" className="rounded border px-3 py-1" disabled={busy}
      onClick={() => setReload(value => value + 1)}>重新加载配置</button>
    {state && config && <form className="space-y-3" onSubmit={save}>
      <p>{state.active ? '购买服务已启用' : '购买服务关闭。保存配置不会开启生产服务。'}</p>
      <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
        <label>名称 <input className="rounded border px-2" value={config.name} required maxLength={64} onChange={e => edit({ name: e.target.value })} /></label>
        <label>售价 <input className="w-24 rounded border px-2" type="number" min={1} max={1_000_000} value={config.price}
          onChange={e => edit({ price: Number(e.target.value) })} required /> 挂号费</label>
        <label>每周限购 <input className="w-20 rounded border px-2" type="number" min={1} max={100}
          value={config.weeklyLimit ?? 3} onChange={e => edit({ weeklyLimit: Number(e.target.value) })} required /> 次</label>
        <label>每包数量 <input className="w-20 rounded border px-2" type="number" min={1} max={100} value={config.total}
          onChange={e => edit({ total: Number(e.target.value) })} required /></label>
        <label>随机数量 <input className="w-20 rounded border px-2" type="number" min={0} max={100} value={config.randomCount}
          onChange={e => edit({ randomCount: Number(e.target.value) })} required /></label>
        <label><input type="checkbox" checked={config.enabled} onChange={e => edit({ enabled: e.target.checked })} /> 上架</label>
      </fieldset>
      <fieldset className="grid gap-2 md:grid-cols-2" disabled={busy}>
        {state.catalog.map(item => <div key={item.code} className="flex flex-wrap items-center gap-2 rounded border p-2">
          <span className="min-w-20">{item.name}{item.exclusive ? '（仅道具包）' : ''}</span>
          <label className="text-sm">保底 <input className="w-16 rounded border px-1" type="number" min={0} max={100}
            aria-label={item.name + '保底数量'} value={config.guaranteed[item.code] ?? 0}
            onChange={e => edit({ guaranteed: { ...config.guaranteed, [item.code]: Number(e.target.value) } })} required /></label>
          <label className="text-sm">掉落 % <input className="w-16 rounded border px-1" type="number" min={0} max={100}
            aria-label={item.name + '掉落权重'} value={config.weights[item.code]}
            onChange={e => edit({ weights: { ...config.weights, [item.code]: Number(e.target.value) } })} required /></label>
        </div>)}
      </fieldset>
      <p>保底 {guarantees} ＋ 随机 {config.randomCount} / 共 {config.total}；概率合计 {weights}%</p>
      <button type="submit" className="rounded border px-3 py-1" disabled={busy || weights !== 100 || guarantees + config.randomCount !== config.total}>保存道具包配置</button>
    </form>}
    {canInspect && <form className="flex flex-wrap items-center gap-2 border-t pt-3" onSubmit={lookup}>
      <label>用户 UID <input className="rounded border px-2" value={uid} onChange={e => setUid(e.target.value)}
        inputMode="numeric" pattern="[0-9]{1,10}" placeholder="例如 01696" required /></label>
      <button type="submit" className="rounded border px-3 py-1" disabled={busy}>查询用户记录</button>
    </form>}
    {audit && <div className="space-y-3" aria-label="用户道具包记录">
      <h3 className="font-semibold">UID {audit.uid} · 各项最近 25 条</h3>
      <p>本周（{audit.quota.weekKey} 起）已购 {audit.quota.purchased} 次，剩余 {audit.quota.remaining}/{audit.quota.weeklyLimit} 次。</p>
      <details><summary>购买记录（{audit.receipts.length}）</summary><ul>{audit.receipts.map(row =>
        <li key={row.id}>{date(row.createdAt)} · {row.price}挂号费 · {row.awards.map(item => item.name + ' ×' + item.quantity).join('、')}</li>)}</ul></details>
      <details><summary>道具库存（{audit.inventory.length} 种）</summary><ul>{audit.inventory.map(row =>
        <li key={row.code}>{items.get(row.code as ShunPackCode) ?? row.code}：可用 {row.available}，待结算或待生效 {row.pending}</li>)}</ul></details>
      <details><summary>专属挑战（{audit.challenges.length}）</summary><ul>{audit.challenges.map(row =>
        <li key={row.id}>{date(row.createdAt)} · {items.get(row.kind)} · {row.status === 'WAITING' ? '等待选择' : row.status === 'TIMED_OUT' ? '超时结算' : row.status === 'CANCELLED' ? '已取消' : '已结算'}{row.delta === null ? '' : ' · ' + row.delta}</li>)}</ul></details>
      <details><summary>自动防御（{audit.defenses.length}）</summary><ul>{audit.defenses.map(row =>
        <li key={row.id}>{date(row.createdAt)} · {row.delta > 0 ? '+' : ''}{row.delta}挂号费</li>)}</ul></details>
      <details><summary>冻结流水（{audit.escrow.length} 条）</summary><ul>{audit.escrow.map(row =>
        <li key={row.id}>{date(row.createdAt)} · {escrowLabels[row.kind]} {row.stake} · 可用 {row.availableBefore} → {row.availableAfter}
          {' · 冻结 '}{row.heldBefore} → {row.heldAfter}{' · 净变动 '}{row.netDelta} · 挑战 {row.challengeId}</li>)}</ul></details>
      <details><summary>挂号费流水（{audit.ledger.length}）</summary><ul>{audit.ledger.map(row =>
        <li key={row.id}>{date(row.createdAt)} · {row.reason ?? '道具包'} · {row.points > 0 ? '+' : ''}{row.points}挂号费</li>)}</ul></details>
    </div>}
  </section>
}
