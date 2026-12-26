'use client'
import { usePopupBlocker } from '@/components/PopupPriority'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { MusicPrescriptionPrinter } from './MusicPrescriptionPrinter'
import { DailyPrescriptionDistribution } from './DailyPrescriptionDistribution'
import { PrescriptionShelf } from './PrescriptionShelf'
import { PrescriptionThemeSelector } from './PrescriptionThemeSelector'
import { SavePrescriptionButton } from './SavePrescriptionButton'
import { CopyPrescriptionLyricsButton } from './CopyPrescriptionLyricsButton'
import type { DailyPrescriptionUser } from '@/lib/daily-prescription-types'
import {
  DEFAULT_DAILY_PRESCRIPTION_THEME,
  normalizeDailyPrescriptionTheme,
  type DailyPrescriptionTheme,
} from '@/lib/daily-prescription-theme'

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
  const claimingRef = useRef(false)
  const claimAccepted = useRef(false)
  const [claiming, setClaiming] = useState(false)
  usePopupBlocker(claiming)
  const [claimPrint, setClaimPrint] = useState<{ code: string; dateKey: string; created: boolean } | null>(null)

  // 账户默认款式与临时预览必须分开：预览只影响当前展示，不写账户设置。
  const [accountTheme, setAccountTheme] = useState<DailyPrescriptionTheme>(DEFAULT_DAILY_PRESCRIPTION_THEME)
  const [previewTheme, setPreviewTheme] = useState<DailyPrescriptionTheme>(DEFAULT_DAILY_PRESCRIPTION_THEME)
  const [themeSaving, setThemeSaving] = useState(false)
  const [themeReady, setThemeReady] = useState(false)
  const [themeError, setThemeError] = useState('')
  // 今日处方领取成功后让处方架重新读取，保证新记录立即可见。
  const [shelfVersion, setShelfVersion] = useState(0)

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const load = () => {
      if (claimingRef.current) return
      setLoading(true)
      setError('')
      request<DrawStatus>({ cache: 'no-store', signal: controller.signal }).then((data) => {
        if (active && !claimingRef.current && (!claimAccepted.current || data.hasDrawn)) setStatus(data)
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

  useEffect(() => {
    let active = true
    fetch('/api/profile/prescription-theme', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { theme?: unknown } | null) => {
        if (!active) return
        // 偏好接口异常或返回未知值时安全回退标准版，不阻塞处方页。
        const resolved = normalizeDailyPrescriptionTheme(payload?.theme) ?? DEFAULT_DAILY_PRESCRIPTION_THEME
        setAccountTheme(resolved)
        setPreviewTheme(resolved)
      })
      .catch(() => {
        if (!active) return
        setAccountTheme(DEFAULT_DAILY_PRESCRIPTION_THEME)
        setPreviewTheme(DEFAULT_DAILY_PRESCRIPTION_THEME)
      })
      .finally(() => { if (active) setThemeReady(true) })
    return () => { active = false }
  }, [])

  async function draw() {
    if (loading || claimingRef.current || claimAccepted.current || status?.hasDrawn) return
    claimingRef.current = true
    setClaiming(true)
    setError('')
    try {
      const data = await request<IssueDrawResult>({ method: 'POST' })
      claimAccepted.current = true
      setClaimPrint({ code: data.draw.prescriptionCode, dateKey: data.draw.dateKey, created: data.created })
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
      claimingRef.current = false
      setClaiming(false)
    }
  }

  const handleClaimPrinted = useCallback((code: string) => {
    if (claimPrint?.code !== code) return
    setClaimPrint(null)
    if (claimPrint.created) setShelfVersion((version) => version + 1)
  }, [claimPrint])

  const handlePreview = useCallback((theme: DailyPrescriptionTheme) => {
    setThemeError('')
    setPreviewTheme(theme)
  }, [])

  const handleRevert = useCallback(() => {
    setThemeError('')
    setPreviewTheme(accountTheme)
  }, [accountTheme])

  const handleSaveTheme = useCallback(async (theme: DailyPrescriptionTheme) => {
    if (themeSaving) return
    setThemeSaving(true)
    setThemeError('')
    try {
      const response = await fetch('/api/profile/prescription-theme', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ theme }),
      })
      const payload = await response.json().catch(() => null) as { theme?: unknown; message?: string } | null
      if (!response.ok) throw new Error(payload?.message || '保存失败')
      const saved = normalizeDailyPrescriptionTheme(payload?.theme) ?? theme
      setAccountTheme(saved)
      setPreviewTheme(saved)
      window.dispatchEvent(new CustomEvent('prescription-theme-updated', { detail: { theme: saved } }))
    } catch (reason) {
      setThemeError(reason instanceof Error ? reason.message : '默认款式保存失败，请稍后重试')
    } finally {
      setThemeSaving(false)
    }
  }, [themeSaving])

  const displayTheme = previewTheme

  return (
    <div className="daily-prescription-experience" data-prescription-theme={displayTheme}>
      <section className="daily-prescription-main">
        <div className="daily-prescription-panel">
          <header className="daily-prescription-page-header">
            <h2>今日处方</h2>
            <div className="daily-prescription-actions">
              <PrescriptionThemeSelector
                accountTheme={accountTheme}
                previewTheme={previewTheme}
                sample={claimPrint ? null : status?.draw ?? null}
                saving={themeSaving}
                error={themeError}
                onPreview={handlePreview}
                onSave={(theme) => void handleSaveTheme(theme)}
                onRevert={handleRevert}
              />
              {status?.draw?.lyric?.text && !claimPrint ? <CopyPrescriptionLyricsButton key={status.draw.prescriptionCode} lyrics={status.draw.lyric.text} /> : null}
              {status?.draw && !claimPrint ? <SavePrescriptionButton data={status.draw} theme={displayTheme} /> : null}
              <Link href="/prescription/history" className="daily-prescription-action">查看历史处方</Link>
            </div>
          </header>
          {error ? <p className="daily-prescription-error" role="alert">{error}</p> : null}
          <MusicPrescriptionPrinter data={themeReady ? status?.draw ?? null : null} theme={displayTheme} claiming={claiming} claimCode={claimPrint?.code} onClaimPrinted={handleClaimPrinted}>
            <button type="button" className="daily-prescription-action" onClick={() => void draw()} disabled={claiming || loading || !themeReady || status?.hasDrawn}>
              {claiming ? '正在领取处方…' : loading || !themeReady ? '正在读取…' : '领取今日处方'}
            </button>
          </MusicPrescriptionPrinter>
          {status?.draw ? (
            <p className="daily-prescription-theme-hint" data-prescription-theme-hint="true">
              当前展示 {displayTheme === 'CLINIC_MINIMAL' ? '简洁版' : '标准版'}
              {displayTheme !== accountTheme ? '（临时预览，未保存）' : ' · 账户默认'}
            </p>
          ) : null}
        </div>
      </section>

      <div className="daily-prescription-sidebar">
        <DailyPrescriptionDistribution refreshKey={shelfVersion} />
        <PrescriptionShelf theme={displayTheme} refreshKey={shelfVersion} pendingDate={claimPrint?.dateKey} />
      </div>
    </div>
  )
}
