'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { RegistrationMoodIcon } from '@/components/RegistrationMoodIcon'
import { countRegistrationMonth, registrationDateLabel, registrationPrescriptionStatus, type RegistrationPrescriptionStatus } from '@/lib/registration-journal'
import { CheckInButton, type CheckInStateChange, type CheckInStats, type TodayCheckIn } from '@/components/CheckInButton'
import { CheckInHistoryDialog } from '@/components/CheckInHistoryDialog'
import { CheckInMakeupEntry } from '@/components/CheckInMakeupEntry'
import { CheckInMessagesPanel } from '@/components/CheckInMessagesPanel'
import { CheckInLikeProvider } from '@/components/checkin-like-context'
import { CheckInGrowthGuideCard } from '@/components/CheckInGrowthGuideCard'
import { TodayRegistrationFeePanel } from '@/components/TodayRegistrationFeePanel'
import type { CheckInDisplayMessageItem, CheckInMessageItem, CheckInMessagePagination, CheckInMessageSort, CheckInNotificationResolutionStatus } from '@/lib/checkin-messages'

export type TodayCheckInPayload = TodayCheckIn

export type CheckInPageSurfaceProps = {
  dailyQuote: string
  activeUsers: number
  todayCount: number
  consecutiveDays: number
  totalCheckIns: number
  moodIndex: number
  todayCheckIn: TodayCheckInPayload
  selectedMessages: CheckInDisplayMessageItem[]
  selectedMessagesPagination?: CheckInMessagePagination
  friendMessages: CheckInMessageItem[]
  friendMessagesPagination?: CheckInMessagePagination
  friendFollowedUserIds?: string[]
  selectedDateValue: string
  todayValue: string
  checkinHistoryKeys?: string[]
  sort: CheckInMessageSort
  sessionUserId?: string
  sessionUserRole?: string
  stats: CheckInStats
  checkinMoodEnabled?: boolean
  focusMessageId?: string
  focusCommentId?: string
  focusErrorKind?: CheckInNotificationResolutionStatus
  focusScope?: 'public' | 'friends'
}

function publicMessagesTitle(title?: string | null) {
  return !title || title === 'E友留言' || title === '公开挂号留言' ? '病友留言' : title
}

function CheckInStatsCard({ activeUsers, todayCount, consecutiveDays, totalCheckIns, monthCount, todayPoints }: Readonly<{
  activeUsers: number
  todayCount: number
  consecutiveDays: number
  totalCheckIns: number
  monthCount: number | null
  todayPoints: number | null
}>) {
  const items = [
    ['连续天数', consecutiveDays],
    ['累计天数', totalCheckIns],
    ['本月挂号', monthCount],
    ['今日奖励', todayPoints === null ? null : '+' + todayPoints],
  ] as const
  return (
    <>
      <dl data-checkin-stats-grid="true" className="registration-stat-grid">
        {items.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>
        ))}
      </dl>
      <p className="registration-public-stats">E院人数 <strong>{activeUsers.toLocaleString('zh-CN')}</strong><span>今日挂号 <strong>{todayCount.toLocaleString('zh-CN')}</strong></span></p>
    </>
  )
}

export function CheckInPageSurface({
  activeUsers,
  todayCount: initialTodayCount,
  consecutiveDays,
  totalCheckIns: initialTotalCheckIns,
  todayCheckIn: initialTodayCheckIn,
  selectedMessages,
  selectedMessagesPagination,
  friendMessages,
  friendMessagesPagination,
  friendFollowedUserIds = [],
  selectedDateValue,
  todayValue,
  checkinHistoryKeys,
  sort,
  sessionUserId,
  sessionUserRole,
  stats: initialStats,
  checkinMoodEnabled = true,
  focusMessageId,
  focusCommentId,
  focusErrorKind,
  focusScope,
}: CheckInPageSurfaceProps) {
  const [todayCheckIn, setTodayCheckIn] = useState(initialTodayCheckIn)
  const [stats, setStats] = useState(initialStats)
  const [todayCount, setTodayCount] = useState(initialTodayCount)
  const [totalCheckIns, setTotalCheckIns] = useState(initialTotalCheckIns)
  const [dateKey, setDateKey] = useState(todayValue)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [newDateKeys, setNewDateKeys] = useState<string[]>([])
  const [prescriptionSnapshot, setPrescriptionSnapshot] = useState<{ date: string; status: RegistrationPrescriptionStatus }>({ date: '', status: 'unknown' })

  useEffect(() => setDateKey(todayValue), [todayValue])

  useEffect(() => {
    const controller = new AbortController()
    const readStatus = async () => {
      try {
        const response = await fetch('/api/entertainment/daily-draw', { cache: 'no-store', signal: controller.signal })
        const json = await response.json().catch(() => null)
        const status = response.ok && json?.data?.todayDateKey === dateKey ? registrationPrescriptionStatus(json.data) : 'unknown'
        if (!controller.signal.aborted) setPrescriptionSnapshot({ date: dateKey, status })
      } catch {
        if (!controller.signal.aborted) setPrescriptionSnapshot({ date: dateKey, status: 'unknown' })
      }
    }
    void readStatus()
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void readStatus() }
    window.addEventListener('pageshow', restore)
    return () => { controller.abort(); window.removeEventListener('pageshow', restore) }
  }, [dateKey])

  useEffect(() => {
    setTodayCheckIn(initialTodayCheckIn)
    setStats(initialStats)
    setTodayCount(initialTodayCount)
    setTotalCheckIns(initialTotalCheckIns)
  }, [initialStats, initialTodayCheckIn, initialTodayCount, initialTotalCheckIns])

  const handleStateChange = useCallback((next: CheckInStateChange) => {
    setTodayCheckIn(next.todayCheckIn)
    if (next.todayValue) {
      setDateKey(next.todayValue)
      const key = next.todayValue
      if (next.todayCheckIn) setNewDateKeys((keys) => keys.includes(key) ? keys : [...keys, key])
    }
    setStats(next.stats)
    setTodayCount((current) => next.todayCount ?? (next.created ? current + 1 : current))
    setTotalCheckIns((current) => next.totalCheckIns ?? (next.created ? current + 1 : current))
  }, [])

  const date = registrationDateLabel(dateKey)
  const rxStatus = prescriptionSnapshot.date === dateKey ? prescriptionSnapshot.status : 'unknown'
  const rxCopy = { available: '领取今日处方', claimed: '查看今日处方', unavailable: '尚未满足领取条件', unknown: '打开每日处方' }[rxStatus]
  const monthKeys = [...(checkinHistoryKeys ?? []), ...newDateKeys, ...(todayCheckIn ? [dateKey] : [])]
  const monthCount = checkinHistoryKeys ? countRegistrationMonth(monthKeys, dateKey) : null
  const canManageMessages = sessionUserRole === 'ADMIN' || sessionUserRole === 'SUPER_ADMIN'

  return (
    <CheckInLikeProvider>
      <div className="registration-journal">
        <header className="registration-mast">
              <div className="registration-mast-copy">
            <p className="registration-eyebrow"><span aria-hidden="true">✚</span> 私家E院 <span aria-hidden="true">/</span> DAILY JOURNAL</p>
            <h1>每日挂号</h1>
            <p className="registration-greeting">今天，也来E院坐坐。</p>
            <p className="registration-lede">记录此刻的心情，给今天留下一点痕迹。</p>
          </div>
          <div className="registration-date">
            <time dateTime={dateKey}>{date.label}<span>{date.weekday}</span></time>
            <span className="registration-day-state" data-issued={!!todayCheckIn} aria-live="polite">{todayCheckIn ? '今日已挂号' : '今日待挂号'}</span>
          </div>
        </header>
        <div className="registration-layout">
          <section data-checkin-main-card="true" className="registration-sheet">
            <div className="registration-entry">
              <CheckInButton
                initialCheckIn={todayCheckIn}
                initialStats={stats}
                checkinMoodEnabled={checkinMoodEnabled}
                todayValue={dateKey}
                onStateChange={handleStateChange}
              />
            </div>
          </section>
          <aside className="registration-sidebar" aria-label="处方和挂号足迹">
            <Link href="/games/daily-prescription" className="registration-prescription" data-prescription-registration-status={rxStatus}>
              <span className="registration-record-art" aria-hidden="true"><RegistrationMoodIcon mood="looping"/></span>
              <span className="registration-prescription-copy"><small>每日音乐 / 01</small><strong>每日处方</strong><span>给今天的自己，开一首歌。</span></span>
              <span className="registration-prescription-cta">{rxCopy}<span aria-hidden="true"> ↗</span></span>
            </Link>
            <section className="registration-side-card" aria-labelledby="registration-stats-title">
              <h2 id="registration-stats-title">我的挂号足迹</h2>
              <CheckInStatsCard activeUsers={activeUsers} todayCount={todayCount} consecutiveDays={stats.consecutiveDays ?? consecutiveDays} totalCheckIns={totalCheckIns} monthCount={monthCount} todayPoints={todayCheckIn?.points ?? null}/>
              <div className="registration-level" data-checkin-level-row="true">
                <span>Lv.{stats.level}</span><span>{stats.points} 挂号费</span><span>{stats.exp} 经验</span>
              </div>
            </section>
            {sessionUserId ? (
              <section className="registration-side-card registration-calendar" aria-labelledby="registration-calendar-title">
                <h2 id="registration-calendar-title">
                  <button type="button" className="registration-calendar-toggle" aria-expanded={calendarOpen} aria-controls="registration-calendar-body"
                    onClick={() => setCalendarOpen((open) => !open)}>
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v6m8-6v6M4 11h16m-11 4h2m3 0h2"/>
                    </svg>
                    <span>挂号日历</span>
                    <small>{calendarOpen ? '收起' : '展开'}</small>
                    <svg className="registration-calendar-chevron" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m4 6 4 4 4-4"/></svg>
                  </button>
                </h2>
                <div id="registration-calendar-body" hidden={!calendarOpen} className="registration-calendar-body">
                  <CheckInHistoryDialog initialDate={dateKey} embedded enabled={calendarOpen} />
                </div>
                <div className="checkin-page-actions"><CheckInMakeupEntry /></div>
              </section>
            ) : null}
          </aside>
        </div>
        <div className="registration-extras">
          <CheckInGrowthGuideCard />
          <TodayRegistrationFeePanel />
        </div>

        <section className="mt-5">
          <CheckInMessagesPanel
            title={publicMessagesTitle('病友留言')}
            scope="public"
            initialMessages={selectedMessages}
            initialPagination={selectedMessagesPagination}
            initialDate={selectedDateValue}
            maxDate={dateKey}
            initialSort={sort}
            sessionUserId={sessionUserId}
            focusMessageId={focusScope === 'friends' ? undefined : focusMessageId}
            focusCommentId={focusScope === 'friends' ? undefined : focusCommentId}
            focusErrorKind={focusScope === 'friends' ? undefined : focusErrorKind}
            canManageMessages={canManageMessages}
          />
        </section>

        <section className="mt-5">
          <CheckInMessagesPanel
            title="好友挂号留言"
            scope="friends"
            initialMessages={friendMessages}
            initialPagination={friendMessagesPagination}
            initialFollowedUserIds={friendFollowedUserIds}
            initialDate={selectedDateValue}
            maxDate={dateKey}
            initialSort={sort}
            sessionUserId={sessionUserId}
            focusMessageId={focusScope === 'friends' ? focusMessageId : undefined}
            focusCommentId={focusScope === 'friends' ? focusCommentId : undefined}
            focusErrorKind={focusScope === 'friends' ? focusErrorKind : undefined}
            emptyText="暂无好友挂号留言"
            canManageMessages={canManageMessages}
          />
        </section>
      </div>
    </CheckInLikeProvider>
  )
}
