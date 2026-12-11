'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createUUID } from '@/lib/utils/uuid'
import { closeDialogSafely, openDialogSafely } from '@/lib/utils/dialog'
import styles from './shun.module.css'

type Choice = 'ROCK' | 'PAPER' | 'SCISSORS' | 'KEEP' | 'SPLIT'
type Challenge = {
  id: string; kind: 'GUESS_AFFECTION' | 'TRUST'; round: number; expiresAt: string
  status: 'WAITING' | 'SETTLED' | 'TIMED_OUT' | 'CANCELLED'
  viewerChoice: Choice | null; peerChoice?: Choice | null; ownDelta: number | null
}
const label: Record<Choice, string> = { ROCK: '石头', PAPER: '布', SCISSORS: '剪刀', KEEP: '独吞', SPLIT: '平分' }

export function ShunChallengeLetter({ id, onClose, onResult }: { id: string; onClose: () => void; onResult: () => void }) {
  const root = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [record, setRecord] = useState<Challenge>()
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
        const data = await response.json() as { challenge: Challenge }
        if (!abort.signal.aborted) { setRecord(data.challenge); setError('') }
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

  async function choose(choice: Choice) {
    if (inFlight.current || !record) return
    inFlight.current = true
    setWorking(true)
    setError('')
    try {
      const response = await fetch('/api/shun-master/challenges', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'choose', id, round: record.round, choice }),
      })
      if (!response.ok) throw new Error('CHOICE_UNAVAILABLE')
      const data = await response.json() as { challenge: Challenge }
      setRecord(data.challenge)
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
        {!record.viewerChoice && <div className={styles.itemDetailActions}>
          {choices.map(choice => <button key={choice} type="button" disabled={working || !!error}
            onClick={() => void choose(choice)}>{label[choice]}</button>)}
        </div>}
      </>}
      {record && record.status !== 'WAITING' && <>
        <p>{record.status === 'TIMED_OUT' ? '挑战已超时结算。' : record.status === 'CANCELLED' ? '挑战结束，道具已退回。' : '挑战已结算。'}</p>
        <p>你的选择：{record.viewerChoice ? label[record.viewerChoice] : '未选择'} · 对方：{record.peerChoice ? label[record.peerChoice] : '未选择'}</p>
        <p>挂号费变化：{(record.ownDelta ?? 0) > 0 ? '+' : ''}{record.ownDelta ?? 0}</p>
      </>}
      {(error || record?.status === 'WAITING') && <button type="button" className={styles.itemMore} disabled={working}
        onClick={() => setRetry(value => value + 1)}>刷新来信状态</button>}
    </div>
  </dialog>
}

export function ShunChallengeStart({ kind, targetId, name, onBack, onStarted }: {
  kind: 'GUESS_AFFECTION' | 'TRUST'; targetId: string; name: string; onBack: () => void; onStarted: (id: string) => void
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
        body: JSON.stringify({ op: 'start', targetId, kind, choice, requestKey: key.current }),
      })
      const data = await response.json() as { challenge?: Challenge; code?: string; message?: string }
      if (!response.ok || !data.challenge) {
        if (response.status >= 500) throw new Error('START_UNKNOWN')
        setUncertain(false)
        key.current = undefined
        setError(data.message ?? (data.code === 'BALANCE' ? '双方可用挂号费不足，暂时不能发起。' : '暂时无法向这位好友发起挑战。'))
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
    <h3>{kind === 'TRUST' ? '信任' : '猜情寻'} · {name}</h3>
    <p>你将消耗一次顺取机会。双方完成前，对方不会看到你的选择。</p>
    <div className={styles.itemDetailActions}>
      {choices.map(value => <button type="button" key={value} aria-pressed={choice === value}
        className={choice === value ? styles.itemTabActive : undefined} disabled={busy || uncertain}
        onClick={() => setChoice(value)}>{label[value]}</button>)}
    </div>
    {error && <p role="alert" className={styles.itemFootnote}>{error}</p>}
    <div className={styles.itemDetailActions}>
      <button type="button" disabled={busy || !choice} onClick={() => void send()}>{uncertain ? '重试确认' : '确认发起'}</button>
      <button type="button" disabled={busy || uncertain} onClick={onBack}>返回</button>
    </div>
  </section>
}
