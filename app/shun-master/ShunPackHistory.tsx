'use client'

import { useRef, useState } from 'react'
import type { PackReceipt } from './ShunPackCard'
import styles from './shun.module.css'
import { ShunDefenseLetters } from './ShunDefenseLetters'
import { ShunPackChallengeHistory } from './ShunPackChallengeHistory'

type Receipt = Pick<PackReceipt, 'id' | 'total' | 'awards'> & { price: number; createdAt: string }

export function ShunPackHistory({ onOpenChallenge }: { onOpenChallenge?: (id: string) => void }) {
  const [receipts, setReceipts] = useState<Receipt[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const loading = useRef(false)

  async function load(next?: string) {
    if (loading.current) return
    loading.current = true
    setBusy(true)
    setError(false)
    try {
      const query = new URLSearchParams({ view: 'history' })
      if (next) query.set('cursor', next)
      const response = await fetch('/api/shun-master/item-pack?' + query, { cache: 'no-store' })
      if (!response.ok) throw new Error('RECEIPTS_UNAVAILABLE')
      const data = await response.json() as { receipts: Receipt[]; nextCursor: string | null }
      setReceipts(previous => next ? [...(previous ?? []), ...data.receipts] : data.receipts)
      setCursor(data.nextCursor)
    } catch {
      setError(true)
    } finally {
      loading.current = false
      setBusy(false)
    }
  }

  return <section aria-label="道具包购买记录">
    {!receipts && <button type="button" className={styles.itemMore} disabled={busy}
      onClick={() => void load()}>查看道具包购买记录</button>}
    {busy && <p className={styles.itemFootnote} role="status">正在加载购买记录…</p>}
    {error && <p className={styles.itemFootnote} role="alert">购买记录暂时无法加载，请重试。</p>}
    {receipts?.length === 0 && <p className={styles.itemFootnote}>还没有道具包购买记录。</p>}
    {!!receipts?.length && <ol className={styles.itemHistory}>
      {receipts.map(receipt => <li key={receipt.id}>
        <details>
          <summary>购买道具包 · {receipt.price}挂号费 · {receipt.total}个道具</summary>
          <ul className={styles.packAwards}>{receipt.awards.map(item => <li key={item.code}>
            <span><strong>{item.name}</strong><small>{item.rarity}</small></span><b>×{item.quantity}</b>
          </li>)}</ul>
        </details>
        <time dateTime={receipt.createdAt}>{new Date(receipt.createdAt).toLocaleString('zh-CN', {
          timeZone: 'Asia/Shanghai', hour12: false,
        })}</time>
      </li>)}
    </ol>}
    {cursor && <button type="button" className={styles.itemMore} disabled={busy}
      onClick={() => void load(cursor)}>加载更多购买记录</button>}
    <ShunPackChallengeHistory onOpen={onOpenChallenge} />
    <ShunDefenseLetters />
  </section>
}
