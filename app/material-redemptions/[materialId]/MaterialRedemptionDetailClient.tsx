'use client'

import { useMaterialReminderAttribution } from '@/components/MaterialReminderAttribution'
import { usePopupBlocker } from '@/components/PopupPriority'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import styles from '../material-studio.module.css'
import { ShareButton } from '@/components/share/ShareButton'
import { createMaterialShareCardData } from '@/lib/material-share-types'
import { createUUID } from '@/lib/utils/uuid'

type MaterialDetail = {
  id: string
  title: string
  description: string
  coverImageUrl: string | null
  instructions: string | null
  cost: number
  stockRemaining: number
  stockTotal: number
  perUserLimit: number
  exchangeStartAt: string
  exchangeEndAt: string
  redeemEndAt: string
  state: string
  stateLabel: string
  redemptionRule: 'DEFAULT' | 'ACTIVITY_REGISTRATION_REQUIRED'
  linkedActivityId: string | null
  linkedActivity: { id: string; title: string; startsAt: string | null; endsAt: string | null; registrationFee: number } | null
  isActivityBound: boolean
  rules: Array<{ type: string; label: string }>
  activityRegistration?: {
    id: string
    status: 'ACTIVE' | 'CANCELLED'
    paidRegistrationFee: number
    verifiedAt: string | null
    checkedInAt: string | null
    checkInSource: string | null
    linkedMaterialRedemption: { id: string; status: string; redeemCode: string; redeemedAt: string | null } | null
  } | null
  eligibility?: { qualified: boolean; reasons: string[]; canExchange: boolean; balanceEnough: boolean; priorQuantity: number; remainingUserQuota: number; progress: Array<{ type: string; operator: string; actual: number | boolean; qualified: boolean }> }
  currentBalance?: number
  publishedAt: string | null
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })
}

function activityMaterialStatusLabel(status: string) {
  if (status === 'REDEEMED') return '已核销'
  if (status === 'CANCELLED' || status === 'REFUNDED') return '兑换已取消'
  return '待核销'
}

export function MaterialRedemptionDetailClient({ materialId,viewerId,reminderSource=null }: { materialId: string;viewerId:string|null;reminderSource?:string|null }) {
  const [material, setMaterial] = useState<MaterialDetail | null>(null)
  const [quantity, setQuantity] = useState(1)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)
  const [exchangeError, setExchangeError] = useState('')
  const [legacyAmbiguous,setLegacyAmbiguous]=useState(false)
  const [pending, setPending] = useState<{ idempotencyKey: string; quantity: number } | null>(null)
  const [success, setSuccess] = useState<{ id: string; totalCost: number; quantity: number } | null>(null)
  usePopupBlocker(busy || confirmOpen || Boolean(pending) || Boolean(success))
  const attribute=useMaterialReminderAttribution()


  useEffect(()=>{if(success)attribute(success.id,reminderSource)},[success,reminderSource,attribute])
  const lock = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const storageKey = viewerId?'ecfc:material-exchange:v4:' + encodeURIComponent(viewerId)+':'+materialId:null

  const readDetail = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch('/api/material-redemptions/' + materialId, { cache: 'no-store', signal })
    const data = await response.json() as { material?: MaterialDetail; message?: string }
    if (!response.ok || !data.material) throw new Error(data.message || '物料不存在')
    return data.material
  }, [materialId])

  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    setMessage('')
    setExchangeError('')
    setSuccess(null)
    setPending(null)
    setLegacyAmbiguous(false)
    setConfirmOpen(false)
    setQuantity(1)
    try {
      const saved = JSON.parse((storageKey?sessionStorage.getItem(storageKey):null) || 'null') as { idempotencyKey?: unknown; quantity?: unknown } | null
      if (typeof saved?.idempotencyKey === 'string' && saved.idempotencyKey.startsWith('material-' + materialId + '-') &&
          typeof saved.quantity === 'number' && Number.isSafeInteger(saved.quantity) && saved.quantity > 0) {
        setPending({ idempotencyKey: saved.idempotencyKey, quantity: saved.quantity })
        setQuantity(saved.quantity)
      }
      else if(storageKey){
        const legacyKey='ecfc:material-exchange:v3:'+materialId
        const old=JSON.parse(sessionStorage.getItem(legacyKey)||'null')
        if(typeof old?.idempotencyKey==='string'&&old.idempotencyKey.startsWith('material-'+materialId+'-')){
          // Historical unscoped intents are not transferred to this account.
          // Only a server-confirmed receipt proves that this account owns one.
          setLegacyAmbiguous(true)
          void fetch('/api/material-redemptions/'+materialId+'/exchange',{cache:'no-store',signal:abort.signal,headers:{'Idempotency-Key':old.idempotencyKey}})
            .then(async response=>response.ok?await response.json():null)
            .then(data=>{
              if(abort.signal.aborted||!data?.order)return
              if(['SUCCESS','REDEEMED'].includes(data.order.status))setSuccess(data.order)
              if(sessionStorage.getItem(legacyKey)&&JSON.parse(sessionStorage.getItem(legacyKey)!).idempotencyKey===old.idempotencyKey)sessionStorage.removeItem(legacyKey)
              setLegacyAmbiguous(false)
            }).catch(()=>undefined)
        }
      }
    } catch { /* storage is optional; retries in this view still reuse the same key */ }
    void readDetail(abort.signal)
      .then(data => { if (!abort.signal.aborted) setMaterial(data) })
      .catch(error => { if (!abort.signal.aborted) setMessage(error instanceof Error ? error.message : '物料加载失败') })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
  }, [readDetail, retry, storageKey, materialId])

  useEffect(() => {
    if (!confirmOpen || !dialogRef.current) return
    const node = dialogRef.current
    const previous = document.activeElement as HTMLElement | null
    node.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !lock.current) { event.preventDefault(); setConfirmOpen(false); return }
      if (event.key !== 'Tab') return
      const controls = Array.from(node.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]'))
      if (!controls.length) { event.preventDefault(); return }
      const active = document.activeElement, first = controls[0], last = controls[controls.length - 1]
      if (event.shiftKey && (active === first || active === node)) { event.preventDefault(); last.focus() }
      if (!event.shiftKey && (active === last || active === node)) { event.preventDefault(); first.focus() }
    }
    node.addEventListener('keydown', handleKey)
    return () => { node.removeEventListener('keydown', handleKey); if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [confirmOpen])

  async function exchange() {
    if (!viewerId || !storageKey || !material || lock.current || success || legacyAmbiguous) return
    lock.current = true
    setBusy(true)
    setExchangeError('')
    try {
      // A lost response must not silently create a second order on retry or refresh.
      const intent = pending || { idempotencyKey: 'material-' + material.id + '-' + createUUID(), quantity }
      setPending(intent)
      try { sessionStorage.setItem(storageKey, JSON.stringify(intent)) } catch { /* keep the in-memory retry key */ }
      const abort = new AbortController()
      const timeout = window.setTimeout(() => abort.abort(), 18000)
      try {
        const response = await fetch('/api/material-redemptions/' + material.id + '/exchange', {
          method: 'POST', signal: abort.signal, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': intent.idempotencyKey }, body: JSON.stringify(intent),
        })
        const data = await response.json() as { order?: { id: string; totalCost: number; quantity: number }; message?: string; code?: string; ok?: boolean }
        if (!response.ok || !data.order) {
          // A rate limit or an ambiguous response is not proof that the first attempt failed.
          if (response.status >= 400 && response.status < 500 && ![401, 403, 408, 429].includes(response.status) && data.ok === false && data.code) {
            setPending(null)
            try { sessionStorage.removeItem(storageKey) } catch { /* storage is optional */ }
          }
          throw new Error(data.message || '还没能确认兑换结果，请继续核对。')
        }
        try { sessionStorage.removeItem(storageKey) } catch { /* storage is optional */ }
        setPending(null)
        setConfirmOpen(false)
        setSuccess(data.order)
        void readDetail().then(setMaterial).catch(() => { /* keep the server-confirmed order visible */ })
      } finally { window.clearTimeout(timeout) }
    } catch (error) {
      setExchangeError(error instanceof Error && error.name !== 'AbortError' && error.name !== 'TypeError' && error.name !== 'SyntaxError' ? error.message : '连接中断，尚未确认结果。可用同一次请求继续核对，不会重复扣费。')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  if (loading) return <main className="site-page-main mx-auto max-w-5xl px-4 py-10"><section className="border border-sky-100 bg-white/90 p-10 text-center font-bold text-slate-500">正在加载物料…</section></main>
  if (!material || message) return <main className={`site-page-main ${styles.page} ${styles.narrow}`}><section className={styles.state} role="alert"><p>{message || '物料不存在'}</p><button type="button" className={styles.secondary} onClick={() => setRetry(x => x + 1)}>重新加载</button></section></main>
  const balanceQuantity = material.cost > 0 && material.currentBalance !== undefined ? Math.floor(material.currentBalance / material.cost) : material.perUserLimit
  const maxQuantity = Math.max(1, Math.min(material.perUserLimit, material.eligibility?.remainingUserQuota || material.perUserLimit, material.stockRemaining, Math.max(1, balanceQuantity)))
  const canExchange = !legacyAmbiguous && !material.isActivityBound && Boolean(material.eligibility?.canExchange && maxQuantity > 0)
  const attemptQuantity = pending?.quantity ?? quantity
  const expectedCost = material.cost * attemptQuantity
  const activity = material.linkedActivity
  const activityRegistration = material.activityRegistration
  const shareCardData = createMaterialShareCardData(material)

  return (
    <main className={`site-page-main ${styles.page} ${styles.narrow}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/material-redemptions" className="text-sm font-black text-brand-700">← 返回物料列表</Link>
        <ShareButton data={shareCardData} label="分享" ariaLabel={`分享物料：${material.title}`} triggerClassName="inline-flex min-h-10 items-center border border-brand-700 px-4 text-sm font-black text-brand-700 hover:bg-sky-50" messageClassName="text-xs font-black text-emerald-700" />
      </div>
      {legacyAmbiguous&&<section className={styles.state} role="status"><p>此浏览器有旧版未确认兑换记录。请先核对当前账号的兑换记录，再开始新兑换。</p><button type="button" className={styles.secondary} onClick={()=>setLegacyAmbiguous(false)}>已核对，开始新兑换</button></section>}
      <section className={styles.detailGrid}>
        <div className={styles.detailCover}>{material.coverImageUrl ? <img src={material.coverImageUrl} alt={material.title} decoding="async" /> : <span className={styles.placeholder} aria-hidden="true">E</span>}</div>
        <div className={styles.detailInfo}>
          <div className="flex items-start justify-between gap-3"><h1 className="min-w-0 break-words text-3xl font-black text-brand-950">{material.title}</h1><span className="shrink-0 border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-black text-brand-700">{material.stateLabel}</span></div>
          {material.isActivityBound && activity ? <section className="mt-5 border border-emerald-200 bg-emerald-50/70 p-4 text-sm font-bold text-emerald-950"><p className="font-black">活动限定</p><p className="mt-2">需报名「{activity.title}」后自动兑换，无需在物料页另行支付挂号费。</p><p className="mt-2">活动时间：{activity.startsAt ? formatDate(activity.startsAt) : '未设置'}{activity.endsAt ? ` — ${formatDate(activity.endsAt)}` : ''}</p>{activityRegistration?.status === 'CANCELLED' ? <p className="mt-3 font-black text-amber-800">你已取消过该活动报名，兑换已取消且不能再次报名。</p> : activityRegistration?.linkedMaterialRedemption ? <p className="mt-3 font-black">已通过活动报名自动兑换 · {activityMaterialStatusLabel(activityRegistration.linkedMaterialRedemption.status)} · 核销码 {activityRegistration.linkedMaterialRedemption.redeemCode}</p> : activityRegistration?.status === 'ACTIVE' ? <p className="mt-3 font-black">已报名，活动物料将在活动核销时同步完成核销。</p> : null}<Link href={`/activities/${activity.id}${reminderSource ? "?reminder="+encodeURIComponent(reminderSource) : ""}`} className="mt-4 inline-flex min-h-10 items-center border border-emerald-700 px-4 text-sm font-black text-emerald-800">前往活动报名</Link></section> : null}
          <dl className="mt-6 grid gap-3 text-sm font-bold text-slate-600 sm:grid-cols-2">
            <div className="border border-sky-100 bg-sky-50/60 p-3"><dt className="text-xs text-slate-500">所需费用</dt><dd className="mt-1 text-lg font-black text-brand-700">{material.isActivityBound ? '已包含在活动报名费中' : material.cost === 0 ? '免费兑换' : `${material.cost} 挂号费`}</dd></div>
            <div className="border border-sky-100 bg-sky-50/60 p-3"><dt className="text-xs text-slate-500">剩余数量</dt><dd className="mt-1 text-lg font-black text-brand-700">{material.stockRemaining} / {material.stockTotal}</dd></div>
            <div className="border border-sky-100 bg-sky-50/60 p-3"><dt className="text-xs text-slate-500">{material.isActivityBound ? '活动开始' : '兑换截止'}</dt><dd className="mt-1 text-sm font-black text-brand-950">{formatDate(material.isActivityBound ? material.exchangeStartAt : material.exchangeEndAt)}</dd></div>
            <div className="border border-sky-100 bg-sky-50/60 p-3"><dt className="text-xs text-slate-500">{material.isActivityBound ? '活动结束' : '核销截止'}</dt><dd className="mt-1 text-sm font-black text-brand-950">{formatDate(material.isActivityBound ? material.exchangeEndAt : material.redeemEndAt)}</dd></div>
          </dl>
          {!material.isActivityBound && material.eligibility ? <div className="mt-5 border border-sky-100 p-4 text-sm font-bold text-slate-600"><p>当前挂号费：<span className="font-black text-brand-700">{material.currentBalance ?? 0}</span></p><p className="mt-2">资格：<span className={material.eligibility.qualified ? 'text-emerald-700' : 'text-rose-700'}>{material.eligibility.qualified ? '已满足' : material.eligibility.reasons.join('；') || '未满足'}</span></p>{!material.eligibility.balanceEnough ? <p className="mt-2 text-rose-700">挂号费不足：需要 {material.cost}，当前 {material.currentBalance ?? 0}</p> : null}<p className="mt-2">本账号还可兑换：{material.eligibility.remainingUserQuota} 件</p></div> : !material.isActivityBound ? <p className="mt-5 border border-amber-100 bg-amber-50 p-4 text-sm font-bold text-amber-800">兑换前需要登录，并会在提交时再次检查资格、库存和挂号费。</p> : null}
          {material.rules.length ? <div className="mt-5"><p className="text-sm font-black text-brand-950">兑换条件</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-bold text-slate-600">{material.rules.map((rule, index) => <li key={`${rule.type}-${index}`}>{rule.label}</li>)}</ul></div> : null}
          {material.eligibility?.progress?.length ? <div className="mt-4 border border-sky-100 bg-sky-50/50 p-4"><p className="text-sm font-black text-brand-950">当前条件进度</p><ul className="mt-2 space-y-2 text-sm font-bold text-slate-600">{material.eligibility.progress.map((progress, index) => <li key={`${progress.type}-${index}`} className="flex items-start justify-between gap-3"><span className="min-w-0 break-words">{material.rules[index]?.label || '兑换条件'}</span><span className={progress.qualified ? 'shrink-0 text-emerald-700' : 'shrink-0 text-rose-700'}>{typeof progress.actual === 'boolean' ? (progress.qualified ? '已满足' : '未满足') : `当前 ${progress.actual}`}</span></li>)}</ul></div> : null}
          {material.instructions ? <div className="mt-5 border-t border-sky-100 pt-5"><p className="text-sm font-black text-brand-950">兑换说明</p><p className="mt-2 whitespace-pre-wrap break-words text-sm font-bold leading-7 text-slate-600">{material.instructions}</p></div> : null}
          {!material.isActivityBound ? <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="text-sm font-black text-brand-950">数量<input type="number" min={1} max={maxQuantity} value={quantity} onChange={(event) => setQuantity(Math.max(1, Math.min(maxQuantity, Number(event.target.value) || 1)))} className="mt-2 block h-11 w-28 border border-sky-200 px-3" disabled={!canExchange || busy || !!pending || !!success} /></label>
            <button type="button" onClick={() => { setExchangeError(''); setConfirmOpen(true) }} disabled={(!canExchange && !pending) || busy || !!success} className="inline-flex min-h-11 flex-1 items-center justify-center bg-brand-950 px-5 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40">{busy ? '提交中…' : pending ? '继续核对上次兑换' : material.state === 'UPCOMING' ? '尚未开始' : material.state === 'PAUSED' ? '兑换已暂停' : material.stockRemaining < 1 ? '暂时无库存' : '确认兑换'}</button>
          </div> : null}
          {success ? <section className={styles.success} role="status"><strong>兑换成功</strong><p>{material.title} · {success.quantity} 件 · 实际消耗 {success.totalCost} 挂号费</p><p>请在截止时间前出示兑换码或二维码核销。</p><Link className={styles.primary} href={`/material-redemptions/orders/${success.id}`}>查看兑换凭证</Link> <Link className={styles.secondary} href="/material-redemptions/me">我的兑换</Link></section> : null}
        </div>
      </section>
      {material.description ? <section className={styles.detailCopy}><h2>物料介绍</h2><p>{material.description}</p></section> : null}
      {confirmOpen ? <div className={styles.dialogBackdrop} role="presentation" onClick={() => { if (!busy) setConfirmOpen(false) }}><div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="material-redemption-confirm-title" className={styles.dialog} onClick={(event) => event.stopPropagation()}><h2 id="material-redemption-confirm-title" className="text-xl font-black text-brand-950">{pending ? '确认上次兑换' : '确认兑换？'}</h2>{material.coverImageUrl ? <img className={styles.confirmThumb} src={material.coverImageUrl} alt="" /> : null}<p className="mt-3 break-words text-lg font-black text-brand-950">{material.title}</p><dl className="mt-5 grid gap-3 text-sm font-bold text-slate-600"><div className="flex justify-between gap-4 border-b border-sky-100 pb-2"><dt>需要消耗</dt><dd className="font-black text-brand-700">{pending ? '按原订单确认' : expectedCost + ' 挂号费'}</dd></div><div className="flex justify-between gap-4 border-b border-sky-100 pb-2"><dt>当前余额</dt><dd className="font-black text-brand-950">{material.currentBalance ?? 0}</dd></div><div className="flex justify-between gap-4 border-b border-sky-100 pb-2"><dt>兑换后余额</dt><dd className="font-black text-brand-950">{material.currentBalance === undefined || pending ? '以确认结果为准' : material.currentBalance - expectedCost}</dd></div><div className="flex justify-between gap-4"><dt>本次数量 / 每人限兑</dt><dd className="font-black text-brand-950">{attemptQuantity} / {material.perUserLimit} 件</dd></div></dl><p className={styles.confirmHelp}>请在核销截止时间前凭兑换码或二维码到场核销。</p>{exchangeError ? <p className={styles.state} role="alert">{exchangeError}</p> : null}<div className={styles.confirmActions}><button type="button" onClick={() => setConfirmOpen(false)} disabled={busy} className="min-h-11 border border-slate-200 px-5 text-sm font-black text-slate-600">取消</button><button type="button" onClick={() => void exchange()} disabled={busy} className="min-h-11 bg-brand-950 px-5 text-sm font-black text-white disabled:opacity-40">{busy ? '兑换中…' : '确认兑换'}</button></div></div></div> : null}
    </main>
  )
}
