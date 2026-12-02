'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PrescriptionArtwork } from './PrescriptionArtwork'
import { SavePrescriptionButton } from './SavePrescriptionButton'
import { PrescriptionUserBadge } from './PrescriptionUserBadge'
import type { DailyPrescriptionUser } from '@/lib/daily-prescription-types'

type DrawResult = {
  dateKey: string
  points: number
  totalPoints: number
  user: DailyPrescriptionUser
  prescriptionCode: string
  issuedAtBeijing: string
  lyric: { text: string; songTitle: string } | null
  weeklyMilestoneRewards?: Array<{ days: number; reward: number }>
}
type DrawStatus = {
  hasDrawn: boolean
  remainingCount: number
  totalPoints: number
  draw: DrawResult | null
}

type IssueDrawResult = {
  created: boolean
  draw: DrawResult
  hasDrawn: true
  remainingCount: 0
}

async function request<T>(init?: RequestInit) {
  const response = await fetch('/api/entertainment/daily-draw', init)
  const payload = await response.json() as { ok?: boolean; data?: T; error?: string }
  if (!response.ok || !payload.ok || !payload.data) throw new Error(payload.error || '请求失败')
  return payload.data
}

export function DailyPrescriptionDetail() {
  const [status, setStatus] = useState<DrawStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const load = () => {
      setLoading(true)
      setError('')
      request<DrawStatus>({ cache: 'no-store', signal: controller.signal }).then((data) => {
        if (active) setStatus(data)
      }).catch((reason: unknown) => {
        if (!active || (reason instanceof DOMException && reason.name === 'AbortError')) return
        setError(reason instanceof Error ? reason.message : '读取今日状态失败')
      }).finally(() => {
        if (active) setLoading(false)
      })
    }

    load()
    window.addEventListener('profile-updated', load)
    return () => {
      active = false
      controller.abort()
      window.removeEventListener('profile-updated', load)
    }
  }, [])

  async function draw() {
    if (loading || status?.hasDrawn) return
    setLoading(true)
    setError('')
    try {
      const data = await request<IssueDrawResult>({ method: 'POST' })
      setStatus({
        hasDrawn: true,
        remainingCount: 0,
        totalPoints: data.draw.totalPoints,
        draw: data.draw,
      })
      window.dispatchEvent(new CustomEvent('user:points-updated', {
        detail: { points: data.draw.totalPoints, gainedPoints: data.created ? data.draw.points : 0 },
      }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '领取失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="daily-prescription-panel">
      <header className="daily-prescription-page-header">
        <h2>今日处方</h2>
        <Link href="/prescription/history" className="daily-prescription-history-link">查看历史处方 →</Link>
      </header>
      {error ? <p className="daily-prescription-error" role="alert">{error}</p> : null}
      {!status?.draw ? (
        <button type="button" onClick={() => void draw()} disabled={loading}>
          {loading ? '正在读取…' : '领取今日处方'}
        </button>
      ) : (
        <article className="prescription-issued">
          <header className="daily-prescription-card-header">
            <div>
              <h3>每日处方</h3>
            </div>
            <PrescriptionUserBadge user={status.draw.user} />
          </header>
          <PrescriptionArtwork data={status.draw} className="prescription-issued-artwork" />
          <div className="prescription-issued-summary">
            <p>今日获得 <strong>+{status.draw.points} 挂号费</strong> · 累计 {status.draw.totalPoints}</p>
            {status.draw.weeklyMilestoneRewards?.length ? <small>本周里程碑奖励：{status.draw.weeklyMilestoneRewards.map((item) => `+${item.reward}`).join('、')} 挂号费</small> : null}
          </div>
          <footer className="daily-prescription-footer">
            <SavePrescriptionButton data={status.draw} />
          </footer>
        </article>
      )}
    </section>
  )
}
