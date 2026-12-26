'use client'
import { usePopupBlocker } from '@/components/PopupPriority'

import Link from 'next/link'
import styles from '../material-studio.module.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { rewardText, type Reward } from './redemption-code-labels'

type RedeemResult = {
  code: string
  campaign: { id: string; name: string }
  reward: Reward
  badgeGranted: boolean
  badgeAlreadyOwned: boolean
  pointsAwarded: number
  messages: string[]
}

const CODE_PATTERN = /^ECFC-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/

function normalize(value: string) {
  return value.trim().toUpperCase()
}

export function RedemptionCodeClient() {
  // Existing notification records can still contain the old inline-history anchor.
  useEffect(() => {
    if (window.location.hash === '#history') window.location.replace('/material-redemptions/me?tab=codes#history')
  }, [])
  const [code, setCode] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  usePopupBlocker(Boolean(code.trim()) || confirming || submitting)
  const [error, setError] = useState('')
  const [result, setResult] = useState<RedeemResult | null>(null)
  const submitLock = useRef(false)

  const normalized = useMemo(() => normalize(code), [code])
  const formatValid = CODE_PATTERN.test(normalized)

  function requestConfirm() {
    setError('')
    if (!normalized) {
      setError('请输入兑换码')
      return
    }
    if (!CODE_PATTERN.test(normalized)) {
      setError('兑换码格式不正确，应形如 ECFC-XXXXXXXX')
      return
    }
    setConfirming(true)
  }

  async function submit() {
    if (submitLock.current) return
    submitLock.current = true
    setSubmitting(true)
    setError('')
    try {
      const response = await fetch('/api/redemption-codes/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ code: normalized }),
      })
      const data = await response.json().catch(() => null) as (RedeemResult & { ok?: boolean; message?: string }) | null
      if (!response.ok || !data?.ok) {
        setError(data?.message || '兑换失败，请稍后重试')
        setConfirming(false)
        return
      }
      setResult(data)
      setConfirming(false)
      setCode('')
    } catch {
      setError('网络异常，请稍后重试')
      setConfirming(false)
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  return (
    <main className={'site-page-main ' + styles.page + ' ' + styles.narrow + ' ' + styles.codePage}>
      <header className={styles.redeemHeader}>
        <nav className={styles.redeemTop} aria-label="兑换入口">
          <Link className={styles.backLink} href="/material-redemptions">← 物料列表</Link>
          <div className={styles.redeemActions}>
            <Link href="/material-redemptions/me?tab=codes">我的兑换</Link>
            <Link href="/material-redemptions/redeem/packet">口令红包 <span aria-hidden="true">›</span></Link>
          </div>
        </nav>
        <h1 className={styles.screenReader}>兑换码</h1>
      </header>

      <section className={styles.codePanel}>
        <label htmlFor="redemption-code" className="text-sm font-black text-[var(--foreground)]">兑换码</label>
        <p className="mt-1 text-xs font-bold text-[var(--foreground-muted)]">格式：ECFC-XXXXXXXX，不区分大小写。</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            autoCapitalize="characters" autoCorrect="off" enterKeyHint="done" id="redemption-code"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            onKeyDown={(event) => { if (event.key === 'Enter') requestConfirm() }}
            placeholder="ECFC-XXXXXXXX"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            className={styles.codeInput}
          />
          <button
            type="button"
            onClick={requestConfirm}
            className={styles.redeemSubmit}
            disabled={!code.trim()}
          >
            兑换
          </button>
        </div>
        {error ? <p className="mt-3 rounded-sm border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-bold text-rose-700" role="alert">{error}</p> : null}
        <p className="mt-3 text-xs font-bold leading-5 text-[var(--foreground-muted)]">每个活动每位用户只能成功兑换一次；兑换成功后奖品立即发放，无法撤销。</p>
      </section>

      {result ? (
        <section className={styles.success} aria-live="polite">
          <p className="text-xs font-black tracking-[0.18em] text-emerald-700">兑换成功</p>
          <h2 className="mt-2 text-xl font-black text-emerald-950 sm:text-2xl">{result.campaign.name}</h2>
          <p className="mt-1 font-mono text-sm font-black text-emerald-800">{result.code}</p>
          <div className="mt-4 flex flex-col gap-3 rounded-sm border border-emerald-200 bg-white/80 p-3 sm:flex-row sm:items-center">
            {result.reward.type !== 'POINTS' && result.reward.badgeIconUrl ? (
              <img src={result.reward.badgeIconUrl} alt="" className="h-14 w-14 shrink-0 rounded-full object-contain" />
            ) : null}
            <div className="min-w-0">
              <p className="text-base font-black text-emerald-950">{rewardText(result.reward)}</p>
              {result.messages.map((message) => <p key={message} className="mt-1 text-sm font-bold text-emerald-800">{message}</p>)}
            </div>
          </div>
          <button type="button" onClick={() => setResult(null)} className={styles.secondary}>继续兑换</button><Link href="/material-redemptions/me?tab=codes" className={styles.secondary}>查看兑换记录</Link>
        </section>
      ) : null}


      {confirming ? (
        <div className={styles.dialogBackdrop} role="dialog" aria-modal="true" aria-labelledby="redeem-confirm-title" onClick={() => { if (!submitting) setConfirming(false) }}>
          <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
            <h2 id="redeem-confirm-title" className="text-lg font-black text-[var(--foreground)]">确认兑换</h2>
            <p className="mt-2 text-sm font-bold leading-6 text-[var(--foreground-muted)]">兑换码 <span className="font-mono text-[var(--foreground)]">{normalized}</span> 兑换后立即发放奖品，且不可撤销。</p>
            <p className="mt-1 text-xs font-bold text-[var(--foreground-muted)]">每个活动每位用户仅能成功兑换一次。</p>
            {error ? <p className="mt-3 text-sm font-bold text-rose-600" role="alert">{error}</p> : null}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirming(false)} disabled={submitting} className="min-h-10 rounded-sm border border-[var(--border)] px-4 text-sm font-black text-[var(--foreground)] disabled:opacity-50">取消</button>
              <button type="button" onClick={() => { void submit() }} disabled={submitting || !formatValid} className="min-h-10 rounded-sm bg-brand-950 px-4 text-sm font-black text-white disabled:opacity-50">{submitting ? '兑换中…' : '确认兑换'}</button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}
