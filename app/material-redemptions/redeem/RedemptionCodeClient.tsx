'use client'

import Link from 'next/link'
import styles from '../material-studio.module.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type Reward = {
  type: 'BADGE' | 'POINTS' | 'BADGE_AND_POINTS' | 'AVATAR_FRAME'
  badgeId: string | null
  avatarFrame?: { name: string; imageUrl: string }
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
}

type RedeemResult = {
  code: string
  campaign: { id: string; name: string }
  reward: Reward
  badgeGranted: boolean
  badgeAlreadyOwned: boolean
  pointsAwarded: number
  messages: string[]
}

type HistoryItem = {
  id: string
  campaignName: string
  code: string
  status: 'PENDING' | 'GRANTED' | 'FAILED'
  reward: Reward | null
  pointsAmount: number
  badgeGranted: boolean
  createdAt: string
  completedAt: string | null
}

const CODE_PATTERN = /^ECFC-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/

function normalize(value: string) {
  return value.trim().toUpperCase()
}

function formatTime(value: string | null) {
  if (!value) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}

function rewardText(reward: Reward | null) {
  if (!reward) return '奖品'
  if (reward.avatarFrame) return '头像框「' + reward.avatarFrame.name + '」'
  const parts: string[] = []
  if (reward.type !== 'POINTS' && reward.badgeName) parts.push(`勋章「${reward.badgeName}」`)
  if (reward.type !== 'BADGE' && reward.pointsAmount > 0) parts.push(`${reward.pointsAmount} 挂号费`)
  return parts.join(' + ') || '奖品'
}

function statusLabel(status: HistoryItem['status']) {
  if (status === 'GRANTED') return '已发放'
  if (status === 'FAILED') return '发放失败'
  return '发放中'
}

export function RedemptionCodeClient() {
  const [code, setCode] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<RedeemResult | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const submitLock = useRef(false)

  const normalized = useMemo(() => normalize(code), [code])
  const formatValid = CODE_PATTERN.test(normalized)

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const response = await fetch('/api/redemption-codes/me', { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { records?: HistoryItem[] } | null
      if (!response.ok) throw new Error('兑换记录暂时未加载')
      setHistory(data?.records || [])
    } catch { setHistoryError('兑换记录暂时未加载') } finally {
      setHistoryLoading(false)
    }
  }, [])

  useEffect(() => { void loadHistory() }, [loadHistory])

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
      void loadHistory()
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
      <header className={styles.header}>
        <div><Link className={styles.backLink} href="/material-redemptions">← 物料列表</Link><h1>兑换码兑换</h1>
        <p className="mt-2 max-w-2xl text-sm font-bold leading-6 text-slate-600">输入兑换码，领取属于你的勋章与挂号费。</p></div>
        <div className="mt-3 flex flex-wrap gap-2 sm:mt-5">
          <Link href="/material-redemptions" className="inline-flex min-h-10 items-center border border-brand-700 px-3 text-sm font-black text-brand-700 sm:min-h-11 sm:px-4">返回礼物页</Link>
          <Link href="/material-redemptions/me" className="inline-flex min-h-10 items-center border border-slate-200 px-3 text-sm font-bold text-slate-500 sm:min-h-11 sm:px-4">我的兑换</Link>
        </div>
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
            className="min-h-11 min-w-0 flex-1 rounded-sm border border-[var(--border)] bg-[var(--background)] px-3 font-mono text-base font-bold tracking-[0.08em] text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
          />
          <button
            type="button"
            onClick={requestConfirm}
            className="inline-flex min-h-11 items-center justify-center rounded-sm bg-brand-950 px-5 text-sm font-black text-white disabled:opacity-50"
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
          <button type="button" onClick={() => setResult(null)} className="mt-4 inline-flex min-h-10 items-center border border-emerald-700 px-4 text-sm font-black text-emerald-800">继续兑换</button>
        </section>
      ) : null}

      <section id="history" className="scroll-mt-24 border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-black text-[var(--foreground)]">兑换记录</h2>
          <button type="button" onClick={() => { setHistoryLoading(true); void loadHistory() }} className="text-xs font-black text-[var(--primary)]">刷新</button>
        </div>
        {historyError ? <p className={styles.state} role="alert">{historyError} <button type="button" className={styles.secondary} onClick={() => void loadHistory()}>重试</button></p> : null}
          {historyLoading ? <p className="mt-4 text-sm font-bold text-[var(--foreground-muted)]">正在加载…</p> : null}
        {!historyLoading && !history.length ? <p className="mt-4 text-sm font-bold text-[var(--foreground-muted)]">还没有兑换记录。</p> : null}
        {history.length ? (
          <ul className="mt-3 grid list-none gap-2 p-0">
            {history.map((item) => (
              <li key={item.id} className="border border-[var(--border)] bg-[var(--background)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-black text-[var(--foreground)]">{item.campaignName}</p>
                  <span className="rounded-sm border border-[var(--border)] px-2 py-0.5 text-xs font-black text-[var(--foreground-muted)]">{statusLabel(item.status)}</span>
                </div>
                <p className="mt-1 text-xs font-bold text-[var(--foreground-muted)]">{rewardText(item.reward)} · {formatTime(item.createdAt)}</p>
                <p className="mt-1 font-mono text-xs font-bold text-[var(--foreground-muted)]">{item.code}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {confirming ? (
        <div className={styles.dialogBackdrop} role="dialog" aria-modal="true" aria-labelledby="redeem-confirm-title" onClick={() => { if (!submitting) setConfirming(false) }}>
          <div className="w-full max-w-sm rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xl sm:p-5" onClick={(event) => event.stopPropagation()}>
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
