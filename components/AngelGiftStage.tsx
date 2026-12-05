'use client'

import Image from 'next/image'
import { useEffect, useState } from 'react'
import type { PharmacyDrawView } from '@/lib/pharmacy'
import styles from './angelGiftV3.module.css'

export type GiftPhase = 'preparing' | 'waiting' | 'opening' | 'revealing'

export function AngelGiftStage({ phase, prize, onAdvance }: {
  phase?: GiftPhase
  prize?: PharmacyDrawView
  onAdvance: (phase: GiftPhase) => void
}) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const change = () => {
      setHidden(document.hidden)
    }
    change()
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  useEffect(() => {
    if (phase !== 'opening' && phase !== 'revealing') return
    // Fallback if animationend is suppressed (background tab or overridden CSS).
    const timer = window.setTimeout(() => onAdvance(phase), hidden ? 0 : phase === 'opening' ? 1150 : 1350)
    return () => window.clearTimeout(timer)
  }, [phase, hidden, onAdvance])

  const revealed = phase === 'revealing' && prize
  return <div className={styles.stage} data-gift-phase={phase || 'idle'} data-hidden={hidden || undefined} aria-hidden="true">
    <div className={styles.halo} />
    <div className={styles.ground} />
    <div className={styles.box}>
      <div className={styles.interior} />
      <div className={styles.lid} onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && phase === 'opening') onAdvance(phase)
      }}><i/><b/></div>
      <div className={styles.body}><i/><span>✦</span></div>
    </div>
    {revealed ? <div className={styles.prize} onAnimationEnd={(event) => {
      if (event.target === event.currentTarget) onAdvance('revealing')
    }}>
      {prize.badge?.imageUrl ? <Image src={prize.badge.imageUrl} alt="" width={110} height={110} unoptimized /> :
        <strong>{prize.prizeType === 'POINTS' ? `+${prize.rewardAmount ?? 0}` : prize.prizeName}</strong>}
    </div> : null}
  </div>
}
