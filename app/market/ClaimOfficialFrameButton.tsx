'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'

const messages: Record<string, string> = {
  SERIES_ALREADY_CHOSEN: '该系列已经选择过，不能重复选择其他款式', SERIES_CONFIRMATION_REQUIRED: '系列已更新，请刷新后重新确认', SERIES_CHANGED: '系列已更新，请刷新确认',
  CONDITIONS_NOT_MET: '还未达成领取条件', PRICE_CHANGED: '价格已变动，请刷新确认',
  INSUFFICIENT_POINTS: '挂号费不足', OFFER_UNAVAILABLE: '暂不可领取', OFFER_EXPIRED: '已结束',
}
export function ClaimOfficialFrameButton({ frameId, points, series }: { frameId: string; points?: number; series?: { id: string; name: string; version: number } }) {
  const router = useRouter()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [claimed, setClaimed] = useState(false)
  const [error, setError] = useState('')
  async function claim() {
    if (lock.current || claimed) return
    if (series && !window.confirm('确认选择「' + series.name + '」的此款头像框？' + (points ? '将使用 ' + points + ' 挂号费。' : '') + ' 该系列每个账号只能选择一次，确认后其余及未来追加款式均不可再领取。')) return
    if (!series && points && !window.confirm('确认使用 ' + points + ' 挂号费兑换？')) return
    lock.current = true
    setBusy(true); setError('')
    try {
      const response = await fetch('/api/avatar-frames/' + encodeURIComponent(frameId) + '/claim', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedPoints: points, ...(series ? { seriesConfirmation: { seriesId: series.id, version: series.version } } : {}) }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: string } | null
        throw new Error((body?.code && messages[body.code]) || '领取失败，请稍后重试。')
      }
      setClaimed(true)
      router.refresh()
    } catch (err) { setError(err instanceof Error ? err.message : '领取失败，请稍后重试。') }
    finally { setBusy(false); lock.current = false }
  }
  return <div>
    <button type="button" disabled={busy || claimed} onClick={() => void claim()} className="min-h-10 w-full rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60">
      {claimed ? '已获得' : busy ? '处理中…' : points ? points + ' 挂号费兑换' : '免费领取'}
    </button>
    {error ? <p className="mt-1 text-xs text-red-700 dark:text-red-300" role="alert">{error}</p> : null}
  </div>
}
