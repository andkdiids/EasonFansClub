'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { closeDialogSafely, openDialogSafely } from '@/lib/utils/dialog'
import styles from './shun.module.css'

type DefenseLetter = { id: string; seat: 'actor' | 'target'; reflected: number; createdAt: string; opponentNickname?: string | null }

export function ShunDefenseLetter({ id, onClose }: { id: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [letter, setLetter] = useState<DefenseLetter>()
  const [failed, setFailed] = useState(false)
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    const element = dialog.current
    if (element) setFallback(!openDialogSafely(element))
    const abort = new AbortController()
    const query = new URLSearchParams({ view: 'defense-letter', id })
    fetch('/api/shun-master/item-pack?' + query, { signal: abort.signal, cache: 'no-store' })
      .then(async res => {
        if (!res.ok) throw new Error('DEFENSE_LETTER_UNAVAILABLE')
        const data = await res.json() as { letter: DefenseLetter }
        if (!abort.signal.aborted) setLetter(data.letter)
      })
      .catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => { abort.abort(); closeDialogSafely(element) }
  }, [id])

  return <dialog ref={dialog} className={styles.packDialog} aria-labelledby={title} aria-modal="true"
    data-overlay-scroll={fallback ? 'modal' : undefined} onCancel={event => { event.preventDefault(); onClose() }}>
    <header className={styles.itemBoxHeader}>
      <h2 id={title}>结果来信 · 对不起，谢谢</h2>
      <button type="button" className={styles.itemHeaderClose} aria-label="关闭" onClick={onClose}>×</button>
    </header>
    <div className={styles.packDialogBody}>
      {failed ? <p role="alert">这封来信暂不可查看。</p> : !letter ? <p role="status">正在读取来信…</p> :
        <><p>{letter.seat === 'target'
          ? '「对不起，谢谢」已自动生效，你免除了本次损失，并反顺了对方 ' + letter.reflected + ' 挂号费。'
          : '对不起，谢谢！本次顺取失败，你反被顺走了 ' + letter.reflected + ' 挂号费。'}</p>
        {letter.opponentNickname && <p>对方：{letter.opponentNickname}</p>}
        <time dateTime={letter.createdAt}>{new Date(letter.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time></>}
    </div>
  </dialog>
}
