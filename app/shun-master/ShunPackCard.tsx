'use client'

import type { ShunPackQuota } from '@/lib/shun-pack-week'

import { useEffect, useId, useRef, useState } from 'react'
import { closeDialogSafely, openDialogSafely } from '@/lib/utils/dialog'
import styles from './shun.module.css'

export type PackOffer = { name: string; price: number; total: number; revision: string; quota: ShunPackQuota }
export type PackReceipt = {
  id: string; balance: number; total: number; quota: ShunPackQuota
  awards: { code: string; name: string; rarity: string; quantity: number }[]
  inventory: { code: string; available: number; pending: number }[]
}

export function ShunPackCard({ offer, onReceipt, iconPaths }: {
  offer: PackOffer; onReceipt: (receipt: PackReceipt) => void; iconPaths: Readonly<Record<string, string>>
}) {
  const titleId = useId()
  const messageId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const request = useRef<{ key: string; revision: string } | null>(null)
  const pending = useRef(false)
  const [phase, setPhase] = useState<'closed' | 'confirm' | 'result'>('closed')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<PackReceipt>()
  const [override, setOverride] = useState<ShunPackQuota>()
  const quota = override ?? offer.quota
  const soldOut = quota.remaining === 0
  useEffect(() => setOverride(undefined), [offer.quota])
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    if (phase === 'closed') { closeDialogSafely(dialog.current); return }
    const element = dialog.current
    if (element && !element.hasAttribute('open')) setFallback(!openDialogSafely(element))
    return () => { closeDialogSafely(element) }
  }, [phase])

  function close() {
    if (pending.current) return
    setPhase('closed')
    window.requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }

  async function purchase() {
    if (pending.current || soldOut) return
    // An ambiguous network failure keeps the same key, including on a retry
    // after closing and reopening this confirmation.
    if (!request.current || request.current.revision !== offer.revision) {
      const crypto = globalThis.crypto
      if (!crypto?.getRandomValues) { setError('当前浏览器无法提交，请更新浏览器后重试。'); return }
      const key = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(18)), n => n.toString(16).padStart(2, '0')).join('')
      request.current = { key, revision: offer.revision }
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/shun-master/item-pack', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestKey: request.current.key, revision: request.current.revision }),
      })
      const payload = await response.json() as { purchase?: PackReceipt; message?: string; code?: string; quota?: ShunPackQuota }
      if (!response.ok || !payload.purchase) {
        if (response.status === 400 || response.status === 409) request.current = null
        if (payload.code === 'WEEKLY_LIMIT' && payload.quota) setOverride(payload.quota)
        setError(payload.message || '暂时无法确认购买结果，请重试。')
        return
      }
      onReceipt(payload.purchase)
      request.current = null
      setReceipt(payload.purchase)
      setPhase('result')
    } catch {
      setError('暂时无法确认购买结果，请重试。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const icon = (code: string) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={iconPaths[code] ?? iconPaths.FRIEND_GIFT} />
  </svg>

  return <div className={styles.packCard} data-shun-pack-card>
    <span className={styles.itemIcon} aria-hidden="true">{icon('FRIEND_GIFT')}</span>
    <div className={styles.packCardCopy}><strong>{offer.name}</strong><small>本周剩余 {quota.remaining}/{quota.weeklyLimit} 次</small></div>
    <button type="button" ref={trigger} disabled={soldOut}
      onClick={() => { if (!soldOut) { setError(''); setPhase('confirm') } }}>
      {soldOut ? '本周已售罄' : offer.price + '挂号费'}
    </button>
    <dialog ref={dialog} className={styles.packDialog} data-overlay-scroll={fallback && phase !== 'closed' ? 'modal' : undefined}
      aria-labelledby={titleId} aria-describedby={phase === 'confirm' ? messageId : undefined} aria-modal="true"
      onCancel={(event) => { event.preventDefault(); close() }}>
      <header className={styles.itemBoxHeader}>
        <h2 id={titleId}>{phase === 'result' ? '本次获得' : offer.name}</h2>
        <button type="button" className={styles.itemHeaderClose} disabled={busy} aria-label="关闭" onClick={close}>×</button>
      </header>
      {phase === 'confirm' && <div className={styles.packDialogBody}>
        <p id={messageId}>共{offer.total}个随机道具，是否确定购买？</p>
        {error && <p role="alert">{error}</p>}
        <div className={styles.itemDetailActions}>
          <button type="button" disabled={busy || soldOut} onClick={() => void purchase()}>{busy ? '正在确认…' : '确定'}</button>
          <button type="button" disabled={busy} onClick={close}>再想想</button>
        </div>
      </div>}
      {phase === 'result' && receipt && <div className={styles.packDialogBody}>
        <ul className={styles.packAwards} aria-label={'共获得' + receipt.total + '个道具'}>
          {receipt.awards.map(item => <li key={item.code}>{icon(item.code)}
            <span><strong>{item.name}</strong><small>{item.rarity}</small></span><b>×{item.quantity}</b>
          </li>)}
        </ul>
        <div className={styles.itemDetailActions}><button type="button" onClick={close}>返回百宝箱</button></div>
      </div>}
    </dialog>
  </div>
}
