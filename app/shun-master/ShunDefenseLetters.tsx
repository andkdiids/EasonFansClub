'use client'

import { useRef, useState } from 'react'
import styles from './shun.module.css'

type Letter = { id: string; reflected: number; createdAt: string; opponentNickname?: string | null }

export function ShunDefenseLetters() {
  const [letters, setLetters] = useState<Letter[]>()
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const inFlight = useRef(false)

  async function load(cursor?: string) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setFailed(false)
    try {
      const query = new URLSearchParams({ view: 'defense-history' })
      if (cursor) query.set('cursor', cursor)
      const response = await fetch('/api/shun-master/item-pack?' + query, { cache: 'no-store' })
      if (!response.ok) throw new Error('DEFENSE_LETTERS_UNAVAILABLE')
      const data = await response.json() as { letters: Letter[]; nextCursor: string | null }
      setLetters(previous => cursor ? [...(previous ?? []), ...data.letters] : data.letters)
      setNext(data.nextCursor)
    } catch {
      setFailed(true)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return <section aria-label="反顺结果来信">
    {!letters && <button type="button" className={styles.itemMore} disabled={busy} onClick={() => void load()}>查看反顺结果来信</button>}
    {failed && <p className={styles.itemFootnote} role="alert">来信暂时无法加载，请重试。</p>}
    {letters?.length === 0 && <p className={styles.itemFootnote}>还没有反顺结果来信。</p>}
    {!!letters?.length && <ol className={styles.itemHistory}>
      {letters.map(letter => <li key={letter.id}><details>
        <summary>结果来信 · 对不起，谢谢</summary>
        <p>{letter.reflected > 0 ? '本次顺取失败，你反被顺走了 ' + letter.reflected + ' 挂号费。' : '本次顺取失败，没有扣除挂号费。'}</p>
        {letter.opponentNickname && <p>对方：{letter.opponentNickname}</p>}
        <time dateTime={letter.createdAt}>{new Date(letter.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time>
      </details></li>)}
    </ol>}
    {next && <button type="button" className={styles.itemMore} disabled={busy} onClick={() => void load(next)}>加载更多来信</button>}
  </section>
}
