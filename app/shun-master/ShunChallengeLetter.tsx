'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createUUID } from '@/lib/utils/uuid'
import { sampleShunClock, useShunClock, formatShunTimeLeft, type ShunClockSample } from './ShunChallengeCountdown'
import { SHUN_CHALLENGE_NOTICE } from './ShunChallengeCountdown'
import { closeDialogSafely, openDialogSafely } from '@/lib/utils/dialog'
import styles from './shun.module.css'

type Choice = 'ROCK' | 'PAPER' | 'SCISSORS' | 'KEEP' | 'SPLIT'
type Challenge = {
  id: string; kind: 'GUESS_AFFECTION' | 'TRUST'; round: number; expiresAt: string
  status: 'WAITING' | 'SETTLED' | 'TIMED_OUT' | 'CANCELLED'
  viewerChoice: Choice | null; peerChoice?: Choice | null; ownDelta: number | null; opponentNickname?: string
}
const label: Record<Choice, string> = { ROCK: '石头', PAPER: '布', SCISSORS: '剪刀', KEEP: '独吞', SPLIT: '平分' }

function HandChoice({ choice }: { choice: Choice }) {
  if (choice === 'KEEP' || choice === 'SPLIT') return label[choice]
  return <svg viewBox="0 0 32 32" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {choice === 'SCISSORS' ? <path d="M11 28c-1-3-4-5-5-8-.6-2 1.5-3 2.6-1.8l2.5 2.3L8.6 8a1.9 1.9 0 0 1 3.6-1l3.1 9 3.4-11a1.9 1.9 0 0 1 3.7 1l-2.5 11.3 1.1-1a2 2 0 0 1 3 .6l1.1 3.2c.5 2.9-1.4 5.3-2.3 8zM15 21l2.5-2.5"/>
      : choice === 'ROCK' ? <path d="M10 27c-1.4-1.3-3.7-4.1-4.5-7-.5-1.7.6-3.4 2.4-3.7l1-.1v-3a2.3 2.3 0 0 1 4.1-1.4 2.4 2.4 0 0 1 4.4-.5 2.4 2.4 0 0 1 4.1.8 2.2 2.2 0 0 1 4.2 1v8.2l-2.1 5.8zM13 12v5m4.4-5.5v5m4.1-4.4v5m-12.6-.7 4.7 1.2c2.3.5 2 3.7-.2 3.7h-2.1"/>
      : <path d="M11 28c-.4-3-5-6.5-6.1-10.8-.6-2 1.3-3.1 2.6-1.8l3.1 3.9V7.7a1.7 1.7 0 0 1 3.4 0V14 4.8a1.7 1.7 0 0 1 3.4 0V14 5.8a1.7 1.7 0 0 1 3.4 0V15 9.2a1.7 1.7 0 0 1 3.4 0v7.3l.5-3.5a1.7 1.7 0 0 1 3.4.3l-.7 7.3c-.3 2.6-2.1 5.2-2.8 7.4z"/>}
  </svg>
}

export function ShunChallengeLetter({ id, onClose, onResult }: { id: string; onClose: () => void; onResult: () => void }) {
  const root = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [record, setRecord] = useState<Challenge>()
  const [clock, setClock] = useState<ShunClockSample | null>(null)
  const serverNow = useShunClock(clock, record?.status === 'WAITING')
  const expired = !!record && serverNow !== null && Date.parse(record.expiresAt) <= serverNow
  const autoRead = useRef(new Set<string>())
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const inFlight = useRef(false)
  const appliedResult = useRef<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    const element = root.current
    if (element) setFallback(!openDialogSafely(element))
    return () => { closeDialogSafely(element) }
  }, [])

  useEffect(() => {
    const abort = new AbortController()
    fetch('/api/shun-master/challenges?id=' + encodeURIComponent(id), { cache: 'no-store', signal: abort.signal })
      .then(async response => {
        if (!response.ok) throw new Error('LETTER_UNAVAILABLE')
        const data = await response.json() as { challenge: Challenge; serverNow: number }
        if (!abort.signal.aborted) { setRecord(data.challenge); setClock(sampleShunClock(data.serverNow)); setError('') }
      })
      .catch(() => { if (!abort.signal.aborted) setError('暂时无法读取神秘来信，请重试。') })
    return () => abort.abort()
  }, [id, retry])

  // Also refresh when a result first arrives through a letter lookup (for
  // example, the scheduled timeout), not just from this browser's own choice.
  useEffect(() => {
    if (!record || record.status === 'WAITING' || appliedResult.current === record.id) return
    appliedResult.current = record.id
    onResult()
  }, [record, onResult])

  useEffect(() => {
    if (!expired || record?.status !== 'WAITING') return
    const key = record.expiresAt
    const revalidate = () => {
      if (document.visibilityState !== 'visible' || autoRead.current.has(key)) return
      autoRead.current.add(key)
      setRetry(value => value + 1)
    }
    // One request after the existing background settlement tick, never a polling loop.
    const timeout = setTimeout(revalidate, 21_000)
    document.addEventListener('visibilitychange', revalidate)
    return () => { clearTimeout(timeout); document.removeEventListener('visibilitychange', revalidate) }
  }, [expired, record])

  async function choose(choice: Choice) {
    if (inFlight.current || !record || expired) return
    inFlight.current = true
    setWorking(true)
    setError('')
    try {
      const response = await fetch('/api/shun-master/challenges', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'choose', id, round: record.round, choice }),
      })
      if (!response.ok) throw new Error('CHOICE_UNAVAILABLE')
      const data = await response.json() as { challenge: Challenge; serverNow: number }
      setRecord(data.challenge)
      setClock(sampleShunClock(data.serverNow))
    } catch {
      setError('暂时无法确认选择，请先刷新来信状态。')
    } finally {
      setWorking(false)
      inFlight.current = false
    }
  }

  const choices: Choice[] = record?.kind === 'TRUST' ? ['KEEP', 'SPLIT'] : ['SCISSORS', 'ROCK', 'PAPER']
  return <dialog ref={root} className={styles.packDialog} aria-labelledby={title} aria-modal="true"
    data-overlay-scroll={fallback ? 'modal' : undefined}
    onCancel={event => { event.preventDefault(); if (!inFlight.current) onClose() }}>
    <header className={styles.itemBoxHeader}>
      <h2 id={title}>神秘来信{record ? (record.kind === 'TRUST' ? ' · 信任' : ' · 猜情寻') : ''}</h2>
      <button type="button" className={styles.itemHeaderClose} aria-label="关闭" disabled={working} onClick={onClose}>×</button>
    </header>
    <div className={styles.packDialogBody}>
      {error && <p role="alert">{error}</p>}
      {!record && !error && <p role="status">正在读取来信…</p>}
      {record?.status === 'WAITING' && <>
        <p>{record.round > 1 ? '上一轮平局。' : ''}{record.viewerChoice ? '你已作出选择，正在等待对方。' : '作出选择后，双方完成前不会看到彼此的选择。'}</p>
        <small>截止：北京时间 {new Date(record.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</small>
        {serverNow !== null && !expired && <p>剩余时间：{formatShunTimeLeft(record.expiresAt, serverNow)}</p>}
        {expired && <p role="status">已到截止时间，正在等待结算。</p>}
        {!expired && !record.viewerChoice && <div className={styles.itemDetailActions} data-hand-choices={record.kind === 'GUESS_AFFECTION' || undefined}>
          {choices.map(choice => <button key={choice} type="button" aria-label={label[choice]} disabled={working || !!error}
            onClick={() => void choose(choice)}><HandChoice choice={choice} /></button>)}
        </div>}
      </>}
      {record && record.status !== 'WAITING' && <>
        <p>{record.status === 'TIMED_OUT' ? '挑战已超时结算。' : record.status === 'CANCELLED' ? '挑战结束，道具已退回。' : '挑战已结算。'}</p>
        {record.opponentNickname && <p>对方：{record.opponentNickname}</p>}
        <p>你的选择：{record.viewerChoice ? label[record.viewerChoice] : '未选择'} · 对方：{record.peerChoice ? label[record.peerChoice] : '未选择'}</p>
        <p>挂号费变化：{(record.ownDelta ?? 0) > 0 ? '+' : ''}{record.ownDelta ?? 0}</p>
      </>}
      {(error || record?.status === 'WAITING') && <button type="button" className={styles.itemMore} disabled={working}
        onClick={() => setRetry(value => value + 1)}>刷新来信状态</button>}
    </div>
  </dialog>
}

export function ShunChallengeStart({ kind, onBack, onStarted }: {
  kind: 'GUESS_AFFECTION' | 'TRUST'; onBack: () => void; onStarted: (id: string) => void
}) {
  const [choice, setChoice] = useState<Choice>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const key = useRef<string | undefined>(undefined)
  const pending = useRef(false)
  const choices: Choice[] = kind === 'TRUST' ? ['KEEP', 'SPLIT'] : ['SCISSORS', 'ROCK', 'PAPER']
  async function send() {
    if (pending.current || !choice) return
    try { key.current ||= createUUID() } catch { setError('暂时无法创建请求，请刷新后重试。'); return }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/shun-master/challenges', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'start', kind, choice, requestKey: key.current }),
      })
      const data = await response.json() as { challenge?: Challenge; code?: string; message?: string }
      if (!response.ok || !data.challenge) {
        if (response.status >= 500) throw new Error('START_UNKNOWN')
        setUncertain(false)
        key.current = undefined
        setError(data.message ?? (data.code === 'BALANCE' ? '双方可用挂号费不足，暂时不能发起。' : '暂时无法向好友发起挑战。'))
        return
      }
      onStarted(data.challenge.id)
    } catch {
      setUncertain(true)
      setError('还没确认是否发起成功。请重试原请求，不会重复扣除。')
    } finally {
      setBusy(false)
      pending.current = false
    }
  }
  return <section className={styles.itemDetail} aria-label="发起专属挑战">
    <h3>{kind === 'TRUST' ? '信任' : '猜情寻'}</h3>
    <p>{kind === 'GUESS_AFFECTION'
      ? '随机挑战一位符合条件的好友，消耗一次顺取机会，不占用你的每日被顺次数。双方完成前，对方不会看到你的选择。'
      : '系统将随机抽取一位符合条件的好友，并消耗一次顺取机会。双方完成前，对方不会看到你的选择。'}</p>
    <p className={styles.itemFootnote}>{SHUN_CHALLENGE_NOTICE}</p>
    <div className={styles.itemDetailActions} data-hand-choices={kind === 'GUESS_AFFECTION' || undefined}>
      {choices.map(value => <button type="button" key={value} aria-label={label[value]} aria-pressed={choice === value}
        className={choice === value ? styles.itemTabActive : undefined} disabled={busy || uncertain}
        onClick={() => setChoice(value)}><HandChoice choice={value} /></button>)}
    </div>
    {error && <p role="alert" className={styles.itemFootnote}>{error}</p>}
    <div className={styles.itemDetailActions}>
      <button type="button" disabled={busy || !choice} onClick={() => void send()}>{uncertain ? '重试确认' : '确认发起'}</button>
      <button type="button" disabled={busy || uncertain} onClick={onBack}>返回</button>
    </div>
  </section>
}
