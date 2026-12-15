'use client'

import { useRef, useState } from 'react'
import { useShunClock, sampleShunClock, formatShunTimeLeft, type ShunClockSample } from './ShunChallengeCountdown'
import styles from './shun.module.css'

type ChallengeEntry = {
  id: string; kind: 'GUESS_AFFECTION' | 'TRUST'; seat: 'actor' | 'target'
  status: 'WAITING' | 'SETTLED' | 'TIMED_OUT' | 'CANCELLED'
  ownDelta: number | null; opponentNickname?: string; createdAt: string; expiresAt: string; settledAt: string | null; attemptRefunded: boolean
}
const statuses = { WAITING: '等待选择', SETTLED: '已结算', TIMED_OUT: '超时结算', CANCELLED: '挑战取消' }
const stamp = (date: string) => new Date(date).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })

export function ShunPackChallengeHistory({ onOpen }: { onOpen?: (id: string) => void }) {
  const [rows, setRows] = useState<ChallengeEntry[]>()
  const [clock, setClock] = useState<ShunClockSample | null>(null)
  const serverNow = useShunClock(clock, rows?.some(row => row.status === 'WAITING') ?? false)
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const inFlight = useRef(false)

  async function load(next?: string) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(false)
    try {
      const query = new URLSearchParams({ view: 'challenge-history' })
      if (next) query.set('cursor', next)
      const res = await fetch('/api/shun-master/item-pack?' + query, { cache: 'no-store' })
      if (!res.ok) throw new Error('CHALLENGE_HISTORY_UNAVAILABLE')
      const payload = await res.json() as { challenges: ChallengeEntry[]; nextCursor: string | null; serverNow: number }
      setRows(previous => next ? [...(previous ?? []), ...payload.challenges] : payload.challenges)
      setCursor(payload.nextCursor)
      setClock(sampleShunClock(payload.serverNow))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return <section aria-label="专属挑战历史">
    {!rows && <button type="button" className={styles.itemMore} disabled={busy} onClick={() => void load()}>查看专属挑战历史</button>}
    {error && <p role="alert" className={styles.itemFootnote}>挑战历史暂时无法加载，请重试。</p>}
    {rows?.length === 0 && <p className={styles.itemFootnote}>暂无专属挑战记录。</p>}
    {!!rows?.length && <ol className={styles.itemHistory}>{rows.map(row => <li key={row.id}>
      <strong>{row.kind === 'TRUST' ? '信任' : '猜情寻'} · {statuses[row.status]}</strong>
      <p>{row.seat === 'actor' ? '发起挑战' : '收到挑战'}：{stamp(row.createdAt)}</p>
      {row.status === 'WAITING' && serverNow !== null && <p>
        {Date.parse(row.expiresAt) > serverNow ? '剩余时间：' + formatShunTimeLeft(row.expiresAt, serverNow) : '已到截止时间，正在等待结算。'}
      </p>}
      {row.opponentNickname && <p>对方：{row.opponentNickname}</p>}
      {row.settledAt && <p>{statuses[row.status]}：{stamp(row.settledAt)}
        {row.ownDelta !== null ? ' · 挂号费 ' + (row.ownDelta > 0 ? '+' : '') + row.ownDelta : ''}
        {row.attemptRefunded && row.seat === 'actor' ? ' · 道具已退回' : ''}</p>}
      {onOpen && <button type="button" className={styles.itemMore} onClick={() => onOpen(row.id)}>查看挑战来信</button>}
    </li>)}</ol>}
    {cursor && <button type="button" className={styles.itemMore} disabled={busy} onClick={() => void load(cursor)}>加载更多挑战</button>}
  </section>
}
