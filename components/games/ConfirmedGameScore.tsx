'use client'

import { useLayoutEffect, useRef } from 'react'

/** Display-only. Assistive technology always sees the confirmed server value. */
export function ConfirmedGameScore({ value, reveal = false }: Readonly<{ value: number; reveal?: boolean }>) {
  const previous = useRef<number | null>(null)
  const visual = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = visual.current
    if (!node) return
    const start = previous.current ?? (reveal ? 0 : value)
    previous.current = value
    const settled = String(value)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (document.hidden || reduced.matches || value <= start) {
      node.textContent = settled
      return
    }

    let frame = 0
    let first: number | null = null
    const finish = () => {
      cancelAnimationFrame(frame)
      node.textContent = settled
    }
    const respectPreferences = () => {
      if (document.hidden || reduced.matches) finish()
    }
    const draw = (now: number) => {
      first ??= now
      const fraction = Math.min(1, (now - first) / 320)
      const eased = 1 - (1 - fraction) ** 3
      node.textContent = String(Math.round(start + (value - start) * eased))
      if (fraction < 1) frame = requestAnimationFrame(draw)
    }
    node.textContent = String(start)
    frame = requestAnimationFrame(draw)
    document.addEventListener('visibilitychange', respectPreferences)
    reduced.addEventListener('change', respectPreferences)
    return () => {
      finish()
      document.removeEventListener('visibilitychange', respectPreferences)
      reduced.removeEventListener('change', respectPreferences)
    }
  }, [reveal, value])
  return <><span className="sr-only">{value}</span><span ref={visual} aria-hidden="true">{value}</span></>
}
