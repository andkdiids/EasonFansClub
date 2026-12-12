'use client'

import { useEffect, useState } from 'react'

export const SHUN_CHALLENGE_NOTICE = '挑战发起后，对方需在12小时内完成应战，超时未应战将自动判定发起方胜利。'

export type ShunClockSample = { serverNow: number; receivedAt: number }

export function sampleShunClock(serverNow: number): ShunClockSample | null {
  return Number.isFinite(serverNow) ? { serverNow, receivedAt: performance.now() } : null
}

export function useShunClock(sample: ShunClockSample | null, active: boolean) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!sample || !active) return
    let timer: ReturnType<typeof setInterval> | undefined
    const clear = () => { if (timer !== undefined) clearInterval(timer) }
    const resume = () => {
      clear()
      if (document.visibilityState !== 'visible') return
      setTick(performance.now())
      timer = setInterval(() => setTick(performance.now()), 1000)
    }
    resume()
    document.addEventListener('visibilitychange', resume)
    return () => { clear(); document.removeEventListener('visibilitychange', resume) }
  }, [sample, active])
  if (!sample) return null
  return sample.serverNow + Math.max(0, tick - sample.receivedAt)
}

export function formatShunTimeLeft(expiresAt: string, serverNow: number) {
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - serverNow) / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':')
}
