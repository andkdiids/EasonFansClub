'use client'

import { useEffect, useRef, useState } from 'react'
import { EmojiPicker } from '@/components/EmojiPicker'
import { RegistrationMoodIcon } from '@/components/RegistrationMoodIcon'
import { RegistrationMessageEdit } from '@/components/RegistrationMessageEdit'
import { BEIJING_TIME_ZONE, formatBeijingDateTimeMinute } from '@/lib/beijing-time'
import { CUSTOM_MOOD_INVALID_MESSAGE, CUSTOM_MOOD_MAX_GRAPHEMES, getMoodDisplay, NO_MOOD_LABEL, countGraphemes, truncateGraphemes, validateCustomMoodInput } from '@/lib/checkin-mood'
import { DAILY_MOODS, getStreakBonus } from '@/lib/daily'
import { CHECK_IN_MESSAGE_MAX_LENGTH } from '@/lib/checkin-message-constants'
import type { CheckInMessageItem } from '@/lib/checkin-messages'

export type TodayCheckIn = {
  checkDate: string | Date
  points: number
  exp: number
  mood: string | null
  moodType?: string | null
  moodEmoji?: string | null
  moodText?: string | null
  message: string | null
  streakDay: number
  createdAt: string | Date
  dailyMessageId?: string | null
  dailyMessageCreatedAt?: string | Date | null
  dailyMessageEditedAt?: string | Date | null
  dailyMessageDeleted?: boolean
  type?: 'NORMAL' | 'MAKEUP_FREE_QUIZ' | 'MAKEUP_PAID' | 'MAKEUP_ADMIN'
  isMakeUp?: boolean
} | null

export type CheckInStats = {
  level: number
  points: number
  exp: number
  consecutiveDays: number
}

export type CheckInStateChange = {
  todayCheckIn: TodayCheckIn
  stats: CheckInStats
  created: boolean
  todayCount?: number
  totalCheckIns?: number
  todayValue?: string
}

function formatBeijingTime(value?: string | Date | null) {
  if (!value) return '暂无'
  return formatBeijingDateTimeMinute(value)
}

function formatCheckInResultMessage(todayCheckIn: NonNullable<TodayCheckIn>) {
  const baseMessage = `今日挂号成功，获得 +${todayCheckIn.points} 挂号费、+${todayCheckIn.exp} 经验`
  const bonus = getStreakBonus(todayCheckIn.streakDay)
  return bonus ? `${baseMessage}（含${bonus.label} +${bonus.points} 挂号费）` : baseMessage
}

function getCurrentBeijingDateKey() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BEIJING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

export function CheckInButton({
  initialCheckIn,
  initialStats,
  checkinMoodEnabled = true,
  todayValue,
  onStateChange,
}: Readonly<{
  initialCheckIn: TodayCheckIn
  initialStats: CheckInStats
  checkinMoodEnabled?: boolean
  todayValue?: string
  onStateChange?: (state: CheckInStateChange) => void
}>) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const supplementTextareaRef = useRef<HTMLTextAreaElement>(null)
  const customMoodInputRef = useRef<HTMLInputElement>(null)
  const moodBeforeCustomRef = useRef('')
  const submittingRef = useRef(false)
  const supplementingRef = useRef(false)
  const knownDateRef = useRef(todayValue || getCurrentBeijingDateKey())
  const refreshPromiseRef = useRef<Promise<void> | null>(null)
  const [mood, setMood] = useState('')
  const [customMoodOpen, setCustomMoodOpen] = useState(false)
  const [customMoodEmoji, setCustomMoodEmoji] = useState('')
  const [customMoodText, setCustomMoodText] = useState('')
  const [customMoodError, setCustomMoodError] = useState('')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [editUnavailableId, setEditUnavailableId] = useState('')
  const [editNotice, setEditNotice] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [supplementDraft, setSupplementDraft] = useState('')
  const [supplementOpen, setSupplementOpen] = useState(false)
  const [supplementNotice, setSupplementNotice] = useState('')
  const [supplementError, setSupplementError] = useState('')
  const [isSupplementing, setIsSupplementing] = useState(false)
  const [todayCheckIn, setTodayCheckIn] = useState<TodayCheckIn>(initialCheckIn)
  const statsRef = useRef(initialStats)
  const canSupplementToday = Boolean(
    todayCheckIn
      && todayCheckIn.type === 'NORMAL'
      && !todayCheckIn.isMakeUp
      && !todayCheckIn.dailyMessageId
      && !todayCheckIn.message?.trim(),
  )

  useEffect(() => {
    setTodayCheckIn(initialCheckIn)
    statsRef.current = initialStats
  }, [initialCheckIn, initialStats])

  useEffect(() => {
    setSupplementOpen(false)
    setSupplementDraft('')
    setSupplementError('')
    setSupplementNotice('')
    setEditNotice('')
  }, [todayCheckIn?.checkDate])

  useEffect(() => {
    if (supplementOpen) supplementTextareaRef.current?.focus()
  }, [supplementOpen])

  useEffect(() => {
    const refresh = async (force = false) => {
      const currentDateKey = getCurrentBeijingDateKey()
      if (!force && currentDateKey === knownDateRef.current) return
      if (refreshPromiseRef.current) return refreshPromiseRef.current

      const previousDateKey = knownDateRef.current
      const promise = (async () => {
        const response = await fetch('/api/checkin', { cache: 'no-store' }).catch(() => null)
        const data = await response?.json().catch(() => null)
        if (!response?.ok || !data) return

        const nextCheckIn = data.todayCheckIn || null
        const responseDateKey = typeof data.todayValue === 'string' ? data.todayValue : currentDateKey
        knownDateRef.current = responseDateKey
        setTodayCheckIn(nextCheckIn)
        const current = statsRef.current
        const nextStats = {
          level: data.level ?? current.level,
          points: data.points ?? current.points,
          exp: data.exp ?? current.exp,
          consecutiveDays: data.consecutiveDays ?? current.consecutiveDays,
        }
        statsRef.current = nextStats
        onStateChange?.({
          todayCheckIn: nextCheckIn,
          stats: nextStats,
          created: false,
          todayValue: responseDateKey,
          todayCount: typeof data.todayCount === 'number' ? data.todayCount : undefined,
          totalCheckIns: typeof data.totalCheckIns === 'number' ? data.totalCheckIns : undefined,
        })
         if (responseDateKey !== previousDateKey) {
          window.dispatchEvent(new CustomEvent('checkin:dayChanged', { detail: { date: responseDateKey } }))
        }
      })().finally(() => {
        refreshPromiseRef.current = null
      })
      refreshPromiseRef.current = promise
      return promise
    }

    const onFocus = () => void refresh()
    const onStorage = (event: StorageEvent) => { if (event.key === 'checkin:last-updated') void refresh(true) }
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    window.addEventListener('storage', onStorage)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('storage', onStorage)
    }
  }, [onStateChange])

  useEffect(() => {
    if (todayValue) knownDateRef.current = todayValue
  }, [todayValue])

  function selectPresetMood(key: string) {
    setMood((current) => current === key ? '' : key)
    setCustomMoodOpen(false)
    setCustomMoodError('')
  }

  function openCustomMood() {
    if (mood === 'CUSTOM') {
      setMood('')
      setCustomMoodOpen(false)
      setCustomMoodError('')
      return
    }
    moodBeforeCustomRef.current = mood
    setMood('CUSTOM')
    setCustomMoodOpen(true)
    setCustomMoodError('')
  }

  function cancelCustomMood() {
    setMood(moodBeforeCustomRef.current)
    setCustomMoodOpen(false)
    setCustomMoodError('')
  }

  function applyCustomMood() {
    const validation = validateCustomMoodInput({ emoji: customMoodEmoji, text: customMoodText })
    if (!validation.ok) {
      setCustomMoodError(validation.reason === 'emoji' ? '请选择一个 Emoji。' : validation.reason === 'too-long' ? CUSTOM_MOOD_INVALID_MESSAGE : '请填写心情文字。')
      return false
    }
    setCustomMoodEmoji(validation.emoji)
    setCustomMoodText(validation.text)
    setMood('CUSTOM')
    setCustomMoodOpen(false)
    setCustomMoodError('')
    return true
  }

  async function checkIn() {
    const currentDateKey = getCurrentBeijingDateKey()
    const dateChangedSinceRender = currentDateKey !== knownDateRef.current
    if (dateChangedSinceRender) {
      // 页面一直保持焦点时不会收到 focus 事件；用户主动点击时直接以服务端当前日期为准，
      // 避免旧日期的 todayCheckIn 状态阻塞新一天的首次挂号。
      knownDateRef.current = currentDateKey
      setTodayCheckIn(null)
    }
    if (submittingRef.current || isSubmitting || (!dateChangedSinceRender && todayCheckIn)) return

    setMessage('')
    setError('')

    if (checkinMoodEnabled && mood === 'CUSTOM' && !applyCustomMood()) return

    submittingRef.current = true
    setIsSubmitting(true)

    try {
      const response = await fetch('/api/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mood: checkinMoodEnabled && mood && mood !== 'CUSTOM' ? mood : null,
          moodType: checkinMoodEnabled && mood ? (mood === 'CUSTOM' ? 'CUSTOM' : 'PRESET') : null,
          moodKey: checkinMoodEnabled && mood && mood !== 'CUSTOM' ? mood : null,
          moodEmoji: checkinMoodEnabled && mood === 'CUSTOM' ? customMoodEmoji : null,
          moodText: checkinMoodEnabled && mood === 'CUSTOM' ? customMoodText : null,
          message: note,
        }),
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.message || '挂号失败')
        return
      }

      if (!data?.checkedToday || !data.todayCheckIn) {
        setError('签到状态异常，请刷新后重试')
        return
      }

      if (typeof data.checkDate === 'string') knownDateRef.current = data.checkDate

      const nextCheckIn = {
        ...data.todayCheckIn,
        dailyMessageCreatedAt: data.todayCheckIn.dailyMessageCreatedAt ?? data.dailyMessage?.createdAt ?? null,
      }
      setTodayCheckIn(nextCheckIn)

      const nextStats = {
        level: data.level ?? statsRef.current.level,
        points: data.points ?? statsRef.current.points,
        exp: data.exp ?? statsRef.current.exp,
        consecutiveDays: data.consecutiveDays ?? statsRef.current.consecutiveDays,
      }

      statsRef.current = nextStats

      onStateChange?.({
        todayCheckIn: nextCheckIn,
        stats: nextStats,
        created: true,
        todayValue: data.checkDate || currentDateKey,
        todayCount: typeof data.todayCount === 'number' ? data.todayCount : undefined,
        totalCheckIns: typeof data.totalCheckIns === 'number' ? data.totalCheckIns : undefined,
      })

      const streakBonus = Number(data.streakBonusRegistrationFee) || 0
      const feeMessage = `今日挂号成功，获得 +${nextCheckIn.points} 挂号费、+${nextCheckIn.exp} 经验`
      const weeklyRewards = Array.isArray(data.weeklyMilestoneRewards)
        ? data.weeklyMilestoneRewards.filter((item: { reward?: unknown }) => Number.isSafeInteger(item?.reward) && Number(item.reward) > 0).map((item: { reward: number }) => `+${item.reward}`).join('、')
        : ''
      const checkInMessage = streakBonus ? `${feeMessage}（含长期患者奖励 +${streakBonus} 挂号费）` : feeMessage
      setMessage(weeklyRewards ? `${checkInMessage}；本周里程碑奖励 ${weeklyRewards} 挂号费` : checkInMessage)
      let createdMessage = data.dailyMessage || null
      if (!createdMessage && data.dailyMessageId) {
        const messagesResponse = await fetch(
          `/api/checkin/messages?date=${encodeURIComponent(data.checkDate)}&scope=public`,
          { cache: 'no-store' },
        )
        const messagesData = await messagesResponse.json().catch(() => null)
        createdMessage = Array.isArray(messagesData?.messages)
          ? messagesData.messages.find((item: { id?: unknown }) => item.id === data.dailyMessageId) || null
          : null
      }
      window.dispatchEvent(
        new CustomEvent('checkin:completed', {
          detail: {
            date: data.checkDate,
            hasMessage: Boolean(data.dailyMessageId),
            dailyMessage: createdMessage,
          },
        }),
      )
      window.localStorage.setItem('checkin:last-updated', `${data.checkDate}:${Date.now()}`)
    } catch {
      setError('挂号失败，请稍后重试')
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  async function supplementMessage() {
    if (supplementingRef.current || isSupplementing || !canSupplementToday) return

    if (!supplementDraft.trim()) {
      setSupplementError('请输入留言内容')
      return
    }

    supplementingRef.current = true
    setIsSupplementing(true)
    setSupplementError('')
    try {
      const response = await fetch('/api/checkin/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: supplementDraft }),
      })
      const data = await response.json().catch(() => null) as {
        message?: string
        checkDate?: string
        todayCheckIn?: TodayCheckIn
        dailyMessage?: CheckInMessageItem | null
        dailyMessageId?: string | null
      } | null

      if (!response.ok) {
        setSupplementError(data?.message || '留言补写失败，请稍后重试')
        return
      }

      const nextCheckIn = data?.todayCheckIn ? { ...data.todayCheckIn, dailyMessageId: data.dailyMessageId ?? data.todayCheckIn.dailyMessageId, dailyMessageCreatedAt: data.dailyMessage?.createdAt ?? null } : null
      if (!data || !nextCheckIn || !nextCheckIn.message) {
        setSupplementError('留言状态异常，请刷新后重试')
        return
      }

      setTodayCheckIn(nextCheckIn)
      setSupplementDraft('')
      setSupplementOpen(false)
      setSupplementNotice('留言已补写')
      setMessage('')
      onStateChange?.({ todayCheckIn: nextCheckIn, stats: statsRef.current, created: false })
      window.dispatchEvent(new CustomEvent('checkin:completed', {
        detail: {
          date: data.checkDate || todayValue || getCurrentBeijingDateKey(),
          hasMessage: true,
          dailyMessage: data.dailyMessage || null,
        },
      }))
      if (data.checkDate) window.localStorage.setItem('checkin:last-updated', `${data.checkDate}:${Date.now()}`)
    } catch {
      setSupplementError('留言补写失败，请检查网络后重试')
    } finally {
      supplementingRef.current = false
      setIsSupplementing(false)
    }
  }

  function renderMessageSupplement() {
    if (!canSupplementToday) return null

    return (
      <div className="mt-3">
        {!supplementOpen ? (
          <button
            type="button"
            onClick={() => {
              setSupplementOpen(true)
              setSupplementError('')
              setSupplementNotice('')
            }}
            disabled={isSubmitting || isSupplementing}
            className="rounded-xl border border-brand-200 bg-white/85 px-3 py-2 text-xs font-black text-brand-700 transition hover:border-brand-400 hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            补写留言
          </button>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void supplementMessage()
            }}
            className="space-y-2 rounded-2xl border border-sky-200 bg-white/85 p-3"
          >
            <label className="block">
              <span className="text-sm font-black text-brand-950">补写今日留言</span>
              <textarea
                ref={supplementTextareaRef}
                value={supplementDraft}
                onChange={(event) => {
                  setSupplementDraft(event.target.value.slice(0, CHECK_IN_MESSAGE_MAX_LENGTH))
                  setSupplementError('')
                }}
                disabled={isSupplementing}
                rows={3}
                maxLength={CHECK_IN_MESSAGE_MAX_LENGTH}
                placeholder="今天还想留下些什么吗？"
                className="mt-1 w-full resize-none rounded-xl border border-sky-100 bg-white px-3 py-2 text-sm font-bold leading-6 text-slate-700 outline-none transition focus:border-brand-300 disabled:opacity-70"
              />
              <span className="mt-1 block text-right text-xs font-bold text-slate-400">{supplementDraft.length}/{CHECK_IN_MESSAGE_MAX_LENGTH}</span>
            </label>
            {supplementError ? <p role="alert" className="text-xs font-black text-red-600">{supplementError}</p> : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSupplementOpen(false)
                  setSupplementError('')
                }}
                disabled={isSupplementing}
                className="rounded-xl border border-sky-100 bg-white px-3 py-2 text-xs font-black text-slate-600 disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={isSupplementing}
                className="rounded-xl bg-brand-700 px-3 py-2 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSupplementing ? '保存中...' : '保存留言'}
              </button>
            </div>
          </form>
        )}
      </div>
    )
  }

  if (todayCheckIn) {
    const selectedMood = getMoodDisplay(todayCheckIn)
    const messageId = todayCheckIn.dailyMessageId
    const canEdit = !!messageId && todayCheckIn.type === 'NORMAL' && !todayCheckIn.isMakeUp
      && !todayCheckIn.dailyMessageEditedAt && !todayCheckIn.dailyMessageDeleted && editUnavailableId !== messageId
    const displayedMessage = !todayCheckIn.dailyMessageDeleted ? todayCheckIn.message : null
    return (
      <div data-checkin-mood-card="true" className="registration-result" data-accent={!!message}>
        <header className="registration-result-head">
          <span className="registration-stamp" aria-hidden="true">E</span>
          <div><p className="registration-eyebrow">今日已挂号</p><h2>今日心情</h2></div>
        </header>
        <div className="registration-result-mood">
          {selectedMood.isCustom && selectedMood.icon ? <span>{selectedMood.icon}</span>
            : todayCheckIn.mood && selectedMood.icon ? <RegistrationMoodIcon mood={todayCheckIn.mood}/> : null}
          <strong>{selectedMood.label || NO_MOOD_LABEL}</strong>
          <small>挂号时间：{formatBeijingTime(todayCheckIn.createdAt)}</small>
        </div>
        <div className="registration-result-note">
          <p className="registration-eyebrow">今天留的话</p>
          {displayedMessage ? <p data-registration-saved-message>{displayedMessage}</p> : <p className="registration-muted">今天没有填写留言。</p>}
          {displayedMessage && todayCheckIn.dailyMessageCreatedAt ? <small>留言提交于 {formatBeijingTime(todayCheckIn.dailyMessageCreatedAt)}</small> : null}
          {canEdit && displayedMessage ? <RegistrationMessageEdit key={messageId} id={messageId} dateKey={todayValue || knownDateRef.current} message={displayedMessage}
            onSaved={(content, editedAt) => {
              const next = { ...todayCheckIn, message: content, dailyMessageEditedAt: editedAt }
              setTodayCheckIn(next)
              onStateChange?.({ todayCheckIn: next, stats: statsRef.current, created: false })
              setEditNotice('留言已修改')
            }}
            onUnavailable={(notice) => { setEditUnavailableId(messageId); setEditNotice(notice) }}
          /> : null}
          {todayCheckIn.dailyMessageEditedAt && displayedMessage ? <small>已使用本日编辑机会</small> : null}
          {renderMessageSupplement()}
        </div>
        <p className="registration-reward" role="status">{message || formatCheckInResultMessage(todayCheckIn)}</p>
        {todayCheckIn.streakDay >= 7 ? <p className="registration-muted">长期患者奖励已生效：每日额外 +7 挂号费。</p> : null}
        {supplementNotice || editNotice ? <p className="registration-muted" role="status">{supplementNotice || editNotice}</p> : null}
      </div>
    )
  }
  return (
    <div className="registration-form">
      {checkinMoodEnabled ? <div>
        <h2 className="registration-form-title">今天的心情 <small>选填</small></h2>
        <div data-checkin-mood-grid="true" className="registration-mood-grid" role="group" aria-label="今天的心情">
          {DAILY_MOODS.map((item) => (
            <button
              key={item.key}
              type="button"
              disabled={isSubmitting}
              onClick={() => selectPresetMood(item.key)}
              className="registration-mood-choice"
              aria-pressed={mood === item.key}
            >
              <RegistrationMoodIcon mood={item.key}/>
              <span>{item.label}</span>
             </button>
          ))}
          <button
            type="button"
            disabled={isSubmitting}
            onClick={openCustomMood}
            className="checkin-custom-mood-choice registration-mood-choice"
            aria-pressed={mood === 'CUSTOM'}
          >
            {customMoodEmoji ? <span aria-hidden="true" className="registration-custom-glyph">{customMoodEmoji}</span> : <RegistrationMoodIcon mood="custom"/>}
            <span>{customMoodText || '自定义'}</span>
           </button>
        </div>
        {customMoodOpen ? (
          <div data-checkin-custom-mood="true" className="checkin-custom-mood-panel relative z-10 mt-3 space-y-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-black text-brand-950">自定义心情</p>
                <p className="mt-1 text-xs font-bold text-slate-500">Emoji 和心情文字都要填写</p>
              </div>
              <div className="relative flex items-center gap-2">
                <span className="grid h-10 min-w-10 place-items-center rounded-xl border border-sky-200 bg-white/80 px-2 text-2xl" aria-label={customMoodEmoji ? `已选择 ${customMoodEmoji}` : '尚未选择 Emoji'}>{customMoodEmoji || '？'}</span>
                <EmojiPicker
                  textareaRef={customMoodInputRef}
                  value={customMoodText}
                  onChange={setCustomMoodText}
                  onSelectEmoji={(emoji) => {
                    setCustomMoodEmoji(emoji)
                    setCustomMoodError('')
                  }}
                  triggerEmoji="😀"
                  triggerLabel="选择 Emoji"
                  disabled={isSubmitting}
                />
              </div>
            </div>
            <label className="block">
              <span className="text-xs font-black text-slate-700">心情文字</span>
              <input
                ref={customMoodInputRef}
                value={customMoodText}
                onChange={(event) => {
                  setCustomMoodText(truncateGraphemes(event.target.value, CUSTOM_MOOD_MAX_GRAPHEMES))
                  setCustomMoodError('')
                }}
                disabled={isSubmitting}
                inputMode="text"
                placeholder="今天很开心"
                className="mt-1 w-full min-w-0 rounded-xl border border-sky-200 bg-white/85 px-3 py-2.5 text-sm font-bold text-slate-700 outline-none transition focus:border-brand-300"
              />
              <span className="mt-1 block text-right text-xs font-bold text-slate-400">{countGraphemes(customMoodText)} / {CUSTOM_MOOD_MAX_GRAPHEMES}</span>
            </label>
            {customMoodError ? <p role="alert" className="text-xs font-black text-red-600">{customMoodError}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={cancelCustomMood} disabled={isSubmitting} className="rounded-xl border border-sky-200 bg-white/80 px-4 py-2 text-sm font-black text-slate-600 disabled:opacity-60">取消</button>
              <button type="button" onClick={applyCustomMood} disabled={isSubmitting} className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-black text-white disabled:opacity-60">使用</button>
            </div>
          </div>
        ) : null}
      </div> : null}

      <div className="registration-composer">
        <label htmlFor="registration-note" className="registration-form-title">给今天留一句话 <small>选填</small></label>
        <textarea id="registration-note" ref={textareaRef} value={note}
          onChange={(event) => setNote(event.target.value.slice(0, CHECK_IN_MESSAGE_MAX_LENGTH))}
          disabled={isSubmitting} rows={3} maxLength={CHECK_IN_MESSAGE_MAX_LENGTH}
          placeholder="此刻的心情、想说的话，或是一句喜欢的歌词……"
          className="registration-note" aria-describedby="registration-note-count"/>
        <div className="registration-note-meta">
          <EmojiPicker textareaRef={textareaRef} value={note} onChange={setNote} maxLength={CHECK_IN_MESSAGE_MAX_LENGTH} disabled={isSubmitting} />
          <small id="registration-note-count">{note.length}/{CHECK_IN_MESSAGE_MAX_LENGTH}</small>
        </div>
      </div>
      <button type="button" onClick={checkIn} disabled={isSubmitting} className="registration-primary" data-registration-submit>
        <span aria-hidden="true">✚</span>{isSubmitting ? '正在挂号…' : '完成今日挂号'}
      </button>
      {message ? <p role="status" className="registration-muted">{message}</p> : null}
      {error ? <p role="alert" className="registration-error">{error}</p> : null}
    </div>
  )
}
