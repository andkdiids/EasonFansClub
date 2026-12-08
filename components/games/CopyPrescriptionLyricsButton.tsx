'use client'

import { useEffect, useRef, useState } from 'react'
import { copyText } from '@/lib/share'

export function CopyPrescriptionLyricsButton({ lyrics }: { lyrics: string }) {
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const attempt = useRef(0)
  useEffect(() => () => {
    attempt.current += 1
    window.clearTimeout(timer.current)
  }, [])

  async function handleCopy() {
    const current = ++attempt.current
    window.clearTimeout(timer.current)
    setFeedback(null)
    let result: 'copied' | 'failed'
    try {
      await copyText(lyrics)
      result = 'copied'
    } catch {
      result = 'failed'
    }
    if (attempt.current !== current) return
    setFeedback(result)
    timer.current = window.setTimeout(() => setFeedback(null), result === 'copied' ? 2200 : 4500)
  }

  return (
    <span className="prescription-copy-action">
      <button type="button" className="daily-prescription-action" onClick={() => void handleCopy()}>复制歌词</button>
      <span role="status" aria-live="polite" className={feedback ? 'prescription-copy-status' : 'sr-only'}>
        {feedback === 'copied' ? '歌词已复制' : feedback === 'failed' ? '复制失败，请重试' : ''}
      </span>
    </span>
  )
}
