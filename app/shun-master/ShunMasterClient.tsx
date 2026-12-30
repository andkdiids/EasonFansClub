'use client'

import { SafeAvatar } from '@/components/SafeAvatar'
import { useDecoration } from '@/components/decorations/DecorationProvider'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { comboEffectLines, SHUN_ATTACK_CODES } from '@/lib/shun-combo'
import { ShunMasterArt } from '@/components/ShunMasterArt'
import { ShunMasterLogo } from '@/components/ShunMasterLogo'
import { AnonymousLetter, type AnonymousLetterData } from '@/components/shun-master/AnonymousLetter'
import { CaptureLetter, type CaptureLetterData } from '@/components/shun-master/CaptureLetter'
import { SendAnonymousLetter } from '@/components/shun-master/SendAnonymousLetter'
import { publicImageUrl } from '@/lib/images'
// Pure, browser-safe: the same helpers the settlement gate uses, so the closed
// state flips at exactly the boundary the server enforces.
import { SHUN_CLOSED_TITLE, isShunOpen, shunOpenHoursHelp, shunOpenHoursHint, shunOpenHoursLine } from '@/lib/shun-open-hours'
import { formatUid } from '@/lib/uid'
// 请求幂等 ID 统一走安全兼容工具：iOS < 15.4（含旧版微信 WKWebView）没有
// crypto.randomUUID，直接调用会在请求发出前抛原生异常；createUUID 会回退到
// getRandomValues 的 RFC 9562 v4 实现，两者都不可用时抛 UUIDGenerationError，
// 由调用方在扣费/扣次数/消耗道具之前安全终止。
import { createUUID } from '@/lib/utils/uuid'
import { closeDialogSafely, isDialogOpen, openDialogSafely } from '@/lib/utils/dialog'
import { detectCryptoPath, recordShunDiag } from '@/lib/shun-diagnostics'
// 个人偏好（「不使用道具」）按账号隔离持久化，读写失败时安全降级为内存状态。
import { readSkipItemPreference, writeSkipItemPreference } from '@/lib/shun-item-preference'
import {
  clearSettledResult, formatShunTime, normalizeShunRecords, normalizeShunResult,
  readSettledResult, saveSettledResult, type NormalizedRound, type ShunPerson,
} from '@/lib/shun-result'
import { ShunLocalBoundary } from '@/components/shun-master/ShunLocalBoundary'
import { ShunChallengeLetter } from './ShunChallengeLetter'
import { ShunDefenseLetter } from './ShunDefenseLetter'
import { ShunItemBox, type GiftDelivery, type ShunBoxData } from './ShunItemBox'
import styles from './shun.module.css'

const MESSAGE_MAX = 60

type Person = ShunPerson
/** 所有渲染用的回合数据必须先经过 normalizeShunResult 收敛。 */
type Round = NormalizedRound
type OpenHours = { openHoursEnabled: boolean; openTime: string; closeTime: string; label: string; open: boolean; nextOpenAt: string | null }
type Status = { enabled: boolean; optedOut: boolean; balance: number; heldBalance?: number; remaining: number; received: number; attempts: number; victimCap: number; goldenMinutes: number
  targetFriendVictimCap?: number; totalVictimCap?: number
  ordinaryUsed?: number; ordinaryRemaining?: number; extraRemaining?: number
  todayLedger?: { taken: number; lost: number; recovered: number }
  /** V6: the daily window exactly as the server judged it for `serverNow`. */
  openHours?: OpenHours
  serverNow: string }
type Filter = 'uninvestigated' | 'investigated'
type IncomingChallenge = { id: string; kind: 'GUESS_AFFECTION' | 'TRUST'; status: 'WAITING' | 'SETTLED' | 'TIMED_OUT' | 'CANCELLED'; answered: boolean; expiresAt: string; createdAt: string; opponentNickname?: string }
type Records = { incomingChallenges?: IncomingChallenge[]; outgoingChallenges?: IncomingChallenge[]; records: Round[]; focused: Round | null; day?: string; today?: string; previousDate?: string | null; nextDate?: string | null; page?: number; maxPage?: number; counts?: Record<Filter, number> }
type Capture = { mode: number; golden?: boolean; candidates: Person[]; serverNow: string; goldenUntil: string }
type Side = 'in' | 'out'

class RequestError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) { super(message) }
}

async function api<T>(path: string, body?: object, method?: 'POST'): Promise<T> {
  const response = await fetch('/api/shun-master/' + path, {
    cache: 'no-store', ...(body || method
      ? { method: method || 'POST', ...(body ? { headers: { 'Content-Type': 'application/json', ...(path === 'attempt' ? { 'X-ECFC-Shun-Outcome': 'v2' } : {}) }, body: JSON.stringify(body) } : {}) }
      : {}),
  }).catch(() => { throw new RequestError('网络连接中断，请重试。') })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new RequestError(data?.message || '请求失败，请重试。', data?.code, response.status)
  return data
}

const balanceFormatter = new Intl.NumberFormat('zh-CN')
const recordClock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const recordCalendar = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' })
const recordToday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' })
function formatRecordDay(value: string, today: boolean) {
  const date = new Date(value + 'T00:00:00+08:00')
  return Number.isFinite(date.getTime()) ? (today ? recordToday : recordCalendar).format(date) : value
}
function formatRecordTime(value: string) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? recordClock.format(date) : '时间未知'
}

function PersonLabel({ person, link = false }: { person: Person | null; link?: boolean }) {
  const avatar = publicImageUrl(person?.avatarUrl)
  const content = <>{person && <SafeAvatar src={avatar} name={person.nickname} uid={person.uid} className={styles.personAvatar} />}<span>{person?.nickname || '神秘 EF'}</span></>
  return person && link
    ? <Link className={styles.person} href={`/user/${formatUid(person.uid)}`}>{content}</Link>
    : <span className={styles.person}>{content}</span>
}

export function ShunMasterClient({ focusedRecord, initialSide, initialGuest, autoLetterId, autoCaptureLetterId, initialItemsOpen = false, sessionUserId, initialChallengeId, initialDefenseLetterId }: {
  initialChallengeId?: string; initialDefenseLetterId?: string; focusedRecord?: string; sessionUserId?: string; initialItemsOpen?: boolean; initialSide: Side; initialGuest: boolean; autoLetterId?: string
  /** V5:一-shot flag from a capture notice that carries a counter note. */
  autoCaptureLetterId?: string
}) {
  const christmasV4 = useDecoration()?.snapshot.activePack?.id === 'merry-christmas'
  const [status, setStatus] = useState<Status>()
  const [box, setBox] = useState<ShunBoxData>()
  const [boxOpen, setBoxOpen] = useState(initialItemsOpen)
  const [boxItem, setBoxItem] = useState<string>()
  const [pageVisible, setPageVisible] = useState(true)
  // 同步镜像：异步赠礼响应返回时，用 ref 判断百宝箱是否仍打开，
  // 避免已关闭/重新打开的弹窗被陈旧响应强切到旧结果页。
  const boxOpenRef = useRef(boxOpen)
  boxOpenRef.current = boxOpen
  const [newItems, setNewItems] = useState(false)
  const [boxError, setBoxError] = useState('')
  const [delivery, setDelivery] = useState<GiftDelivery>()
  const boxRequests = useRef(new Map<string, string>())
  const targetRequest = useRef<string | undefined>(undefined)
  const attemptItems = useRef<string[] | undefined>(undefined)
  const [side, setSide] = useState<Side>(initialSide)
  const [recordDay, setRecordDay] = useState<string | null>(null)
  const [outPage, setOutPage] = useState(1)
  const [investigationFilter, setInvestigationFilter] = useState<Filter>('uninvestigated')
  const [investigationPages, setInvestigationPages] = useState<Record<Filter, number>>({ uninvestigated: 1, investigated: 1 })
  const [recordFocus, setRecordFocus] = useState(focusedRecord)
  const [recordFocusSide, setRecordFocusSide] = useState(initialSide)
  const incomingPage = investigationPages[investigationFilter]
  const [listState, setListState] = useState<{ key: string; data: Records }>()
  const recordsPanel = useRef<HTMLElement>(null)
  const viewportAnchor = useRef<number | null>(null)
  const [recordsMinHeight, setRecordsMinHeight] = useState(0)
  const [result, setResult] = useState<Round>()
  const [capture, setCapture] = useState<{ id: string; data: Capture }>()
  const [caught, setCaught] = useState<Round>()
  const caughtRowIndex = useRef(0)
  const [selected, setSelected] = useState<number>()
  const [now, setNow] = useState<number>()
  const [clockOffset, setClockOffset] = useState(0)
  const [error, setError] = useState('')
  const [guest, setGuest] = useState(initialGuest)
  const [busy, setBusyState] = useState('')
  // 异步回调里直接读 busy state 会拿到旧闭包值（例如 notify 完成后同一帧
  // 调 startTake，仍看到 busy='notify'），因此以 ref 作为权威的“请求中”标记，
  // state 只负责渲染。所有 setBusy 调用都经这个包装，二者不会失配。
  const busyRef = useRef('')
  const setBusy = useCallback((value: string) => { busyRef.current = value; setBusyState(value) }, [])
  const [loading, setLoading] = useState(false)
  const [recordError, setRecordError] = useState('')
  // The take is settled first; the letter is a separate, later decision.
  const [step, setStep] = useState<'result' | 'write' | 'sending' | 'animate' | 'delivered' | 'expired'>('result')
  const [notice, setNotice] = useState('')
  const [message, setMessage] = useState('')
  const [letter, setLetter] = useState<AnonymousLetterData>()
  const letterOpenerRef = useRef<HTMLButtonElement | null>(null)
  const [letterBusy, setLetterBusy] = useState(false)
  const [letterError, setLetterError] = useState('')
  // Re-opening a letter from the record list skips the delivery animation.
  const [letterInstant, setLetterInstant] = useState(false)
  // Capture counter note reading view (the caught actor's side).
  const [captureLetterView, setCaptureLetterView] = useState<CaptureLetterData>()
  const [captureLetterBusy, setCaptureLetterBusy] = useState(false)
  const [captureLetterError, setCaptureLetterError] = useState('')
  // Capture counter note: the result is settled first, the note is a separate,
  // later decision that reuses the very same delivery animation.
  const [captureStep, setCaptureStep] = useState<'result' | 'write' | 'sending' | 'animate' | 'delivered' | 'expired'>('result')
  const [captureMessage, setCaptureMessage] = useState('')
  // Permanent opt-out confirmation. Kept local and unchecked by default; the
  // exit entry only ever renders inside the collapsed-by-default rules block.
  const [optOutOpen, setOptOutOpen] = useState(false)
  const [optOutAck, setOptOutAck] = useState(false)
  // Visible landing spot after an overlay closes: the capture picker, the
  // settlement panel or one record row. Without it the state changes but the
  // user sees nothing, which was the reported "no feedback" bug.
  const [pendingFocus, setPendingFocus] = useState<string[] | null>(null)
  const lock = useRef(false)
  const slowNotice = useRef<number | undefined>(undefined)
  const slowNotice2 = useRef<number | undefined>(undefined)
  const requestId = useRef<string | null>(null)
  const sequence = useRef(0)
  const dialog = useRef<HTMLDialogElement>(null)
  // One notification click may only open one envelope: guards against React
  // re-renders and StrictMode double effects replaying the animation.
  const letterRequested = useRef(false)
  // One notification click may only open one counter note.
  const captureLetterRequested = useRef(false)
  // A notification deep link must land on its record once, not on every render.
  const focusOnce = useRef(false)
  const loadItems = useCallback(async () => {
    try {
      const data = await api<ShunBoxData>('items?view=pack')
      setBox(data)
      if (data.enabled) {
        const acquisition = data.history.find((entry) => ['DAILY_MAIN', 'COMMUNITY_DROP', 'WEEKLY_REWARD', 'GIFT_RECEIVED'].includes(entry.type))
        try { setNewItems(!!acquisition && (!sessionUserId||sessionStorage.getItem('ecfc-shun-last-viewed-item:'+sessionUserId) !== acquisition.id)) }
        catch { setNewItems(false) }
      }
    } catch {
      // A box refresh is independent of fee settlement and the letter flow.
    }
  }, [sessionUserId])
  useEffect(() => {
    const refresh = () => void loadItems()
    window.addEventListener('shun-item-acquired', refresh)
    return () => window.removeEventListener('shun-item-acquired', refresh)
  }, [loadItems])
  useEffect(() => {
    if (!boxOpen || !box?.enabled) return
    const entry = box.history.find((row) => ['DAILY_MAIN', 'COMMUNITY_DROP', 'WEEKLY_REWARD', 'GIFT_RECEIVED'].includes(row.type))
    if (entry) {
      try { if(sessionUserId)sessionStorage.setItem('ecfc-shun-last-viewed-item:'+sessionUserId, entry.id) } catch { /* optional session storage */ }
    }
    setNewItems(false)
  }, [box, boxOpen,sessionUserId])

  const statusRequest = useRef(0)
  const lastWallet = useRef<{ available: number; held: number } | undefined>(undefined)
  useEffect(() => () => { statusRequest.current++ }, [])
  const loadStatus = useCallback(async () => {
    const accepted = ++statusRequest.current
    try {
      const response = await api<Status>('status?view=web-v5')
      if (accepted !== statusRequest.current) return
      setStatus(response)
      const wallet = { available: response.balance, held: response.heldBalance ?? 0 }
      const last = lastWallet.current
      lastWallet.current = wallet
      if (!last || last.available !== wallet.available || last.held !== wallet.held) {
        window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } }))
      }
      setClockOffset(Date.parse(response.serverNow) - Date.now())
      setGuest(false)
    } catch (error) {
      if (accepted !== statusRequest.current) return
      if (error instanceof RequestError && error.status === 401) { setGuest(true); return }
      setError(error instanceof Error ? error.message : '状态加载失败。')
    }
  }, [])
  // Keep the record viewport tall enough before React removes the previous
  // list. Otherwise an empty response (or just loading) clamps document scroll.
  function reserveRecordViewport() {
    const panel = recordsPanel.current
    if (!panel || window.scrollY < 1) return
    const { top } = panel.getBoundingClientRect()
    if (top >= window.innerHeight) return
    viewportAnchor.current = window.scrollY
    setRecordsMinHeight(Math.ceil(window.innerHeight - top))
  }
  useEffect(() => {
    function releaseWhenLeavingRecords() {
      if (viewportAnchor.current === null || window.scrollY + 36 >= viewportAnchor.current) return
      viewportAnchor.current = null
      setRecordsMinHeight(0)
    }
    window.addEventListener('scroll', releaseWhenLeavingRecords, { passive: true })
    return () => window.removeEventListener('scroll', releaseWhenLeavingRecords)
  }, [])
  const displayedRecords = useRef('')
  const recordCache = useRef(new Map<string, { data: Records; saved: number }>())
  const recordKey = side === 'out' ? (recordDay ? 'day:' + recordDay : 'today') : investigationFilter + ':' + incomingPage
  const list = listState?.key === recordKey ? listState.data : undefined
  const currentRecordQuery = useRef({ recordKey, side, recordDay, investigationFilter, incomingPage, recordFocus, recordFocusSide })
  currentRecordQuery.current = { recordKey, side, recordDay, investigationFilter, incomingPage, recordFocus, recordFocusSide }
  const loadRecords = useCallback(async (refresh = true) => {
    const q = currentRecordQuery.current
    const version = ++sequence.current
    const current = () => version === sequence.current && currentRecordQuery.current.recordKey === q.recordKey
      && currentRecordQuery.current.recordFocus === q.recordFocus
    const query = new URLSearchParams({ side: q.side })
    if (q.side === 'out' && q.recordDay) query.set('day', q.recordDay)
    if (q.side === 'in') { query.set('investigation', q.investigationFilter); query.set('page', String(q.incomingPage)) }
    if (q.recordFocus && q.side === q.recordFocusSide && !focusOnce.current) query.set('record', q.recordFocus)
    if (refresh) recordCache.current.clear()
    setLoading(true)
    setRecordError('')
    if (displayedRecords.current !== q.recordKey) {
      displayedRecords.current = q.recordKey
      const cached = recordCache.current.get(q.recordKey)
      setListState(cached && Date.now() - cached.saved < 30_000 ? { key: q.recordKey, data: cached.data } : undefined)
    }
    try {
      const next = await api<Records>('record-pages?' + query)
      if (!current()) return
      const safe: Records = { ...next, records: normalizeShunRecords(next?.records),
        focused: next?.focused ? normalizeShunResult(next.focused) : null }
      recordCache.current.set(q.recordKey, { data: { ...safe, focused: null }, saved: Date.now() })
      while (recordCache.current.size > 8) {
        const oldest = recordCache.current.keys().next().value
        if (oldest === undefined) break
        recordCache.current.delete(oldest)
      }
      setListState({ key: q.recordKey, data: safe })
      if (q.side === 'in' && safe.page && safe.page !== q.incomingPage) {
        setInvestigationPages(prev => ({ ...prev, [q.investigationFilter]: safe.page! }))
      }
    } catch (error) {
      if (current()) setRecordError(error instanceof Error ? error.message : '记录加载失败。')
    } finally {
      if (current()) setLoading(false)
    }
  }, [])
  const [challengeId, setChallengeId] = useState(initialChallengeId)
  const [defenseLetterId, setDefenseLetterId] = useState(initialDefenseLetterId)
  useEffect(() => { if (!initialGuest) { void loadStatus(); void loadItems() } }, [initialGuest, loadStatus, loadItems])
  const signedIn = !!status
  useEffect(() => { if (signedIn) void loadRecords(side === 'in') }, [signedIn, loadRecords, recordKey, recordFocus, side])
  // 「前往调查」从通知里带着 roundId 进来：记录加载完成后滚到对应那条，
  // 让点击一定落在看得见、可操作的目标上（未抓捕时同一行就有「抓捕追回」）。
  useEffect(() => {
    if (focusOnce.current || !recordFocus || list?.focused?.id !== recordFocus) return
    focusOnce.current = true
    setPendingFocus(['shun-record-' + recordFocus, 'shun-records'])
  }, [recordFocus, list])
  const openLetter = useCallback(async (id: string, instant = false, opener?: HTMLButtonElement) => {
    letterOpenerRef.current = opener ?? null
    setLetterInstant(instant)
    try {
      setLetter(await api<AnonymousLetterData>('letter/' + encodeURIComponent(id)))
      setLetterError('')
    } catch {
      // Missing, hidden, expired or foreign letters degrade silently: no empty
      // envelope and no error banner, the record list behaves as before.
      setLetter(undefined)
    }
  }, [])
  const openCaptureLetter = useCallback(async (id: string) => {
    try {
      setCaptureLetterView(await api<CaptureLetterData>('capture-letter/' + encodeURIComponent(id)))
      setCaptureLetterError('')
    } catch {
      // Missing, hidden or foreign notes degrade silently: no empty sheet and no
      // error banner, the record list behaves exactly as before.
      setCaptureLetterView(undefined)
    }
  }, [])
  useEffect(() => {
    if (!autoCaptureLetterId || !signedIn || captureLetterRequested.current) return
    captureLetterRequested.current = true
    const url = new URL(window.location.href)
    if (url.searchParams.has('captureLetter')) {
      url.searchParams.delete('captureLetter')
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    void openCaptureLetter(autoCaptureLetterId)
  }, [autoCaptureLetterId, signedIn, openCaptureLetter])
  useEffect(() => {
    if (!autoLetterId || !signedIn || letterRequested.current) return
    letterRequested.current = true
    // Drop the one-shot flag from the address bar so a refresh, a back
    // navigation or a re-render can never replay the delivery animation.
    const url = new URL(window.location.href)
    if (url.searchParams.has('letter')) {
      url.searchParams.delete('letter')
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    void openLetter(autoLetterId)
  }, [autoLetterId, signedIn, openLetter])
  useEffect(() => {
    const update = () => setNow(Date.now() + clockOffset)
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [clockOffset])
  /**
   * V6: the daily window must flip without a reload.
   *
   * The one-second tick is already corrected by the server clock offset, so the
   * boundary lands on the right second locally; the status request that follows
   * re-syncs the authoritative values (and picks up an admin change). The server
   * still re-checks the window inside the settlement transaction, so a wrong
   * client clock can only mislead the display, never authorise a take.
   */
  const openHours = status?.openHours
  const openNow = openHours ? isShunOpen(openHours, new Date(now ?? Date.now())) : true
  const openState = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (!openHours) return
    if (openState.current === undefined) { openState.current = openNow; return }
    if (openState.current === openNow) return
    openState.current = openNow
    void loadStatus()
  }, [openHours, openNow, loadStatus])
  // Returning to the tab must re-sync instead of trusting a page that may have
  // been asleep for hours (or a laptop that was suspended across the boundary).
  useEffect(() => {
    if (!status) return
    const resync = () => { if (document.visibilityState === 'visible') void loadStatus() }
    window.addEventListener('focus', resync)
    document.addEventListener('visibilitychange', resync)
    return () => {
      window.removeEventListener('focus', resync)
      document.removeEventListener('visibilitychange', resync)
    }
  }, [status, loadStatus])
  // P0 修复：<dialog>.showModal 在 iOS < 15.4 的 WebKit 中不存在。旧代码在
  // 此 effect 里无条件调用它，且只在 setResult（服务端已确认顺取成功）后
  // 首次执行 —— 异常从 effect 冒泡到 app/error.tsx，表现为「顺取成功却
  // 整页崩溃」。统一走特性检测工具，不支持时以 CSS 降级为固定覆盖层。
  useEffect(() => {
    const modal = dialog.current
    const visible = !!result && step !== 'animate'
    if (visible && !isDialogOpen(modal)) {
      const native = openDialogSafely(modal)
      recordShunDiag(native ? 'dialog-native' : 'dialog-fallback', {
        requestId: result?.id,
        dialogMode: native ? 'native' : 'fallback',
      })
    } else if (!visible && isDialogOpen(modal)) {
      closeDialogSafely(modal)
    }
  }, [result, step])

  // 阶段化诊断：未捕获异常 / Promise rejection / 局部边界错误都进入受控环，
  // 只记录错误类型与堆栈摘要，不记录用户身份或请求内容。
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (!event.error) return
      recordShunDiag('unhandled-error', {
        errorName: event.error?.name, errorStack: event.error?.stack, boundary: 'window',
      })
    }
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason
      recordShunDiag('unhandled-rejection', {
        errorName: reason instanceof Error ? reason.name : 'PromiseRejection',
        errorStack: reason instanceof Error ? reason.stack : undefined,
        boundary: 'window',
      })
    }
    const onBoundary = (event: Event) => {
      const detail = (event as CustomEvent<{ label?: string; name?: string; stack?: string }>).detail
      recordShunDiag('render-error', {
        errorName: detail?.name, errorStack: detail?.stack, boundary: detail?.label,
      })
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    window.addEventListener('ecfc-shun-boundary-error', onBoundary)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
      window.removeEventListener('ecfc-shun-boundary-error', onBoundary)
    }
  }, [])

  // 服务端已成功但客户端在展示阶段中断：刷新后恢复权威结果提示，绝不重新发起顺取。
  useEffect(() => {
    const settled = readSettledResult(sessionUserId)
    if (!settled) return
    clearSettledResult(sessionUserId)
    recordShunDiag('recovery', { requestId: settled.id, transactionConfirmed: true })
    setNotice(`上次顺取已完成，已获得 ${settled.amount} 挂号费。`)
  }, [sessionUserId])

  // 记录操作前的视口位置，状态更新后在下一帧把同一行拉回原处。
  // 以真实记录 ID 为锚点（不用数组下标），列表重排也不会落到别人那条。
  const scrollAnchor = useRef<{ id: string; top: number; at: number } | null>(null)
  const holdScrollPosition = (id: string) => {
    if (typeof document === 'undefined') return
    const node = document.getElementById(id)
    if (node) scrollAnchor.current = { id, top: node.getBoundingClientRect().top, at: Date.now() }
  }
  useEffect(() => {
    const held = scrollAnchor.current
    if (!held) return
    scrollAnchor.current = null
    // 用户已经自己滚开了就不要抢回旧位置。
    if (Date.now() - held.at > 1500) return
    const node = document.getElementById(held.id)
    if (!node) return
    const delta = node.getBoundingClientRect().top - held.top
    if (Math.abs(delta) >= 1) window.scrollBy(0, delta)
  }, [list, capture, caught, captureStep, letter])
  // Scrolls the first candidate target that exists, so a click that closes an
  // overlay always ends on something the user can see and act on.
  useEffect(() => {
    if (!pendingFocus?.length || letter || captureLetterView) return
    const node = pendingFocus
      .map((id) => document.getElementById(id))
      .find((element): element is HTMLElement => element !== null)
    if (!node) return
    // 已经在视口内就不滚动：滚动只用于「从通知进来」这种跨屏跳转。
    const rect = node.getBoundingClientRect()
    const inView = rect.top >= 0 && rect.bottom <= window.innerHeight
    if (!inView) node.scrollIntoView?.({ block: 'center', behavior: 'auto' })
    node.focus({ preventScroll: true })
    setPendingFocus(null)
  }, [pendingFocus, list, capture, caught, letter, captureLetterView])

  async function perform(name: string, action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(name)
    setError('')
    try { await action() } catch (error) {
      setError(error instanceof Error ? error.message : '操作失败，请重试。')
    } finally {
      lock.current = false
      setBusy('')
    }
  }
  async function confirmOptOut() {
    if (!optOutAck) return
    await perform('opt-out', async () => {
      const response = await api<{ optedOut: boolean }>('opt-out', undefined, 'POST')
      setOptOutOpen(false)
      setOptOutAck(false)
      setNotice('你已永久退出顺大师')
      await loadStatus()
      if (!response.optedOut) setError('退出未生效，请稍后重试。')
    })
  }
  const usableItem = (code: string) => box?.enabled && box.items.some((item) => item.code === code && item.enabled && item.available > 0)

  // V4.2.4 顺取前道具选择：三种攻击类道具可同时勾选，效果叠加。
  // 与服务端结算枚举同源，避免客户端多出或少算一种道具。
  const ATTACK_ORDER = SHUN_ATTACK_CODES
  type TargetFriend = { id: string; uid: number; nickname: string; displayName: string; remark: string | null; avatarUrl: string | null }
  /** 当前「真的能用」的攻击性道具：库存可用 + 后台启用，不是百宝箱总数。 */
  const usableAttackItems = (source?: ShunBoxData) => source?.enabled
    ? source.items.filter((item) => (ATTACK_ORDER as readonly string[]).includes(item.code) && item.enabled && item.available > 0)
    : []
  const takeItems = usableAttackItems(box)
  const pendingAttack = box?.enabled ? box.items.filter((item) => (ATTACK_ORDER as readonly string[]).includes(item.code) && item.pending > 0) : []
  const [pickOpen, setPickOpen] = useState(false)
  const [pickMode, setPickMode] = useState<'choose' | 'items' | 'friends'>('choose')
  const [selectedCodes, setSelectedCodes] = useState<string[]>([])
  const [pickFriends, setPickFriends] = useState<TargetFriend[]>()
  const [friendQuery, setFriendQuery] = useState('')
  const [friendCursor, setFriendCursor] = useState<string | null>(null)
  const [friendTotal, setFriendTotal] = useState(0)
  const [friendLoading, setFriendLoading] = useState(false)
  const [friendSelected, setFriendSelected] = useState<string>()
  const friendRequest = useRef(0)
  const [pickError, setPickError] = useState('')
  // 「不使用道具」：只控制普通顺取是否自动弹出道具选择窗，不禁用道具系统。
  // 按账号隔离持久化在 localStorage；读写失败时安全降级为当前页面内存状态。
  const [skipItems, setSkipItems] = useState(false)
  useEffect(() => { setSkipItems(readSkipItemPreference(sessionUserId)) }, [sessionUserId])
  function toggleSkipItems() {
    setSkipItems((current) => {
      const next = !current
      writeSkipItemPreference(sessionUserId, next)
      return next
    })
  }

  const previewLines = useMemo(() => comboEffectLines(selectedCodes.filter((code) =>
    (SHUN_ATTACK_CODES as readonly string[]).includes(code)) as Array<'TARGET_FRIEND' | 'DOUBLE_AMOUNT' | 'EXTRA_SUSPECT'>), [selectedCodes])
  const selectedName = (code: string) => (box?.enabled ? box.items.find((item) => item.code === code)?.name : undefined)
    ?? ({ TARGET_FRIEND: '任我顺', DOUBLE_AMOUNT: '碌卡', EXTRA_SUSPECT: '十面埋伏' } as Record<string, string>)[code] ?? code

  /**
   * 唯一的顺取入口：顺一手、不留言并再顺一手、留言后再顺、X 关闭后再顺、
   * 连续多次、顺手牵羊加次数、网络恢复、刷新重进，全部走这里。
   *
   * 判断顺序：请求锁/结算确认 → 剩余次数 → 已激活或已明确选择的道具 →
   * 「不使用道具」→ 当前可用攻击性道具 → 直接顺取 / 打开选择窗。
   * 客户端只决定「要不要询问」，道具合法性仍由服务端最终校验。
   */
  async function startTake() {
    if (lock.current || busyRef.current || !status?.remaining || !openNow) return
    // 统一入口先结束上一笔的“展示态”：原生 dialog 处于 top layer 时，
    // 后面的道具选择器会被遮罩整体盖住，用户看到的就是“点了没反应”。
    // 这里只清展示状态，不碰结算、通知确认与幂等记录。
    closeDialogSafely(dialog.current)
    setResult(undefined)
    setStep('result')
    setMessage('')
    setPickError('')
    setFriendQuery('')
    setFriendCursor(null)
    setFriendTotal(0)
    setFriendSelected(undefined)
    setPickFriends(undefined)
    // 已激活/已明确选择的道具：任何勾选状态都原样带入结算，绝不静默清除。
    const activated = pendingAttack.map((item) => item.code)
    setSelectedCodes(activated)
    // 百宝箱还没拿到（首次进入、接口失败后重试）时先取一次真实库存，
    // 否则会把「不知道」当成「没有」，让有道具的用户被直接顺取。
    let snapshot = box
    if (!snapshot) {
      lock.current = true
      try { snapshot = await api<ShunBoxData>('items?view=pack'); setBox(snapshot) } catch { snapshot = undefined }
      finally { lock.current = false }
    }
    // 已勾选「不使用道具」：直接结算，不弹窗、不看库存。
    if (skipItems) { void attempt(undefined, activated); return }
    // 未勾选但没有「当前可用」的攻击性道具：直接普通顺取，不弹空的窗口。
    const available = usableAttackItems(snapshot)
    if (!available.length) { void attempt(undefined, activated); return }
    setPickMode('choose')
    setPickOpen(true)
    void loadItems()
  }

  async function loadPickFriends(sequence: number, append: boolean) {
    setPickError('')
    setFriendLoading(true)
    const query = new URLSearchParams({ q: friendQuery.trim() })
    if (append && friendCursor) query.set('cursor', friendCursor)
    try {
      const data = await api<{ friends: TargetFriend[]; total: number; nextCursor: string | null }>('target-friends?' + query)
      if (sequence !== friendRequest.current) return
      setPickFriends((previous) => append ? [...(previous || []), ...data.friends] : data.friends)
      setFriendTotal(data.total)
      setFriendCursor(data.nextCursor)
    } catch {
      if (sequence === friendRequest.current) setPickError('无法加载可顺取好友，请重试。')
    } finally {
      if (sequence === friendRequest.current) setFriendLoading(false)
    }
  }

  // 200–300ms 防抖；序号保证旧请求不会覆盖新搜索结果。
  useEffect(() => {
    if (!pickOpen || pickMode !== 'friends') return
    const sequence = ++friendRequest.current
    setFriendLoading(true)
    const timer = window.setTimeout(() => { void loadPickFriends(sequence, false) }, 250)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendQuery, pickOpen, pickMode])

  function closePick() {
    setPickOpen(false)
    setSelectedCodes([])
    setFriendSelected(undefined)
  }

  async function cancelPending(code: string) {
    await submitBoxItem('pending-item', { code, cancel: true })
    setSelectedCodes((previous) => previous.filter((item) => item !== code))
  }

  async function cancelAllPending() {
    // submitBoxItem owns the request lock; do not wrap these calls in another
    // perform() or the nested calls would be silently skipped.
    for (const item of pendingAttack) await cancelPending(item.code)
  }

  /** 确认道具组合：未选任我顺直接结算；选了任我顺进入服务端筛选后的好友列表。 */
  function confirmSelection() {
    const codes = ATTACK_ORDER.filter((code) => selectedCodes.includes(code))
    if (!codes.length) { closePick(); void attempt(undefined, []); return }
    if (codes.includes('TARGET_FRIEND')) {
      setFriendSelected(undefined)
      setPickMode('friends')
      return
    }
    closePick()
    void attempt(undefined, [...codes])
  }

  function confirmFriend() {
    if (!friendSelected) return
    const codes = ATTACK_ORDER.filter((code) => selectedCodes.includes(code))
    closePick()
    void attempt(friendSelected, [...codes])
  }

  function readPending<T>(action: string): T | undefined {
    if (!sessionUserId) return undefined
    try {
      const value = sessionStorage.getItem(`shun-request:${sessionUserId}:${action}`)
      return value ? JSON.parse(value) as T : undefined
    } catch { return undefined }
  }

  function savePending(action: string, value?: unknown) {
    if (!sessionUserId) return
    const key = `shun-request:${sessionUserId}:${action}`
    try {
      if (value === undefined) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, JSON.stringify(value))
    } catch { /* The in-memory request is still available in this tab. */ }
  }

  function isRejectedRequest(error: unknown) {
    return error instanceof RequestError && error.status && error.status < 500 && error.status !== 429
  }

  async function submitBoxItem(action: string, fields: Record<string, unknown> = {}) {
    await perform(action, async () => {
      setBoxError('')
      const key = JSON.stringify([action, fields])
      let itemRequestId = boxRequests.current.get(key) ?? readPending<string>(key)
      if (itemRequestId === undefined) {
        // 生成失败时在发送任何请求之前终止：不扣挂号费、不扣次数、不消耗道具。
        try { itemRequestId = createUUID() } catch { throw new RequestError('暂时无法完成操作，请稍后重试。') }
      }
      boxRequests.current.set(key, itemRequestId)
      savePending(key, itemRequestId)
      try {
        if (action === 'gift') {
          const outcome = await api<GiftDelivery>('gift', { requestId: itemRequestId })
          // 响应期间百宝箱已被关闭：服务端结算照常生效（库存/历史照常刷新），
          // 但不再把已关闭的弹窗切到旧结果页；重开时默认进入「我的道具」。
          if (boxOpenRef.current) setDelivery(outcome)
        } else {
          await api(action, { ...fields, requestId: itemRequestId })
        }
        boxRequests.current.delete(key)
        savePending(key)
        window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } }))
        // 时光倒流 / 最佳损友同样就地更新这一行，不能把用户甩回顶部。
        const captureRecord = action.startsWith('capture/') ? action.split('/')[1] : undefined
        if (captureRecord) holdScrollPosition(`shun-record-${captureRecord}`)
        await Promise.all([loadStatus(), loadItems(), ...(action.startsWith('capture/') ? [loadRecords()] : [])])
      } catch (error) {
        if (isRejectedRequest(error)) {
          boxRequests.current.delete(key)
          savePending(key)
        }
        if (boxOpen) setBoxError(error instanceof Error ? error.message : '暂时无法使用道具。')
        else throw error
      }
    })
  }

  function attempt(friendId?: string, items?: string[]) {
    return perform('attempt', async () => {
      setResult(undefined)
      setStep('result')
      setError('')
      setNotice('')
      const pending = readPending<{ id: string; friendId?: string; items?: string[] }>('attempt')
      if (!requestId.current && pending) {
        requestId.current = pending.id
        targetRequest.current = pending.friendId
        attemptItems.current = pending.items
      }
      const nextItems = JSON.stringify(items ?? [])
      if (requestId.current && (friendId !== targetRequest.current || nextItems !== JSON.stringify(attemptItems.current ?? []))) {
        throw new RequestError('请先重试上一笔顺取。')
      }
      if (!requestId.current) {
        targetRequest.current = friendId
        attemptItems.current = items ?? []
        // 生成失败时在发送请求前终止：按钮由 perform 恢复，挂号费与次数不受影响。
        try { requestId.current = createUUID() } catch { throw new RequestError('暂时无法完成操作，请稍后重试。') }
        savePending('attempt', { id: requestId.current, friendId, items: attemptItems.current })
      }
      // The same request id is reused after a timeout, refresh or retry, so a
      // committed settlement is never repeated with a fresh random draw.
      slowNotice.current = window.setTimeout(() => setNotice('还在寻找幸运的 EF，请稍候…'), 3000)
      slowNotice2.current = window.setTimeout(() => setNotice('正在确认顺取结果，请勿重复操作。'), 10000)
      const idempotencyId = requestId.current
      recordShunDiag('request', { requestId: idempotencyId, cryptoPath: detectCryptoPath() })
      try {
        const raw = await api<unknown>('attempt', {
          requestId: idempotencyId,
          friendId: targetRequest.current,
          items: attemptItems.current ?? [],
        })
        // 服务端事务已经提交：从这里起任何展示层异常都不得回滚、重试或伪装成失败。
        recordShunDiag('response', { requestId: idempotencyId, statusHttp: 200 })
        requestId.current = null
        attemptItems.current = undefined
        savePending('attempt')
        recordShunDiag('transaction-confirmed', { requestId: idempotencyId, transactionConfirmed: true })
        window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } }))

        if (raw && typeof raw === 'object' && 'outcome' in raw && raw.outcome === 'DEFENDED'
          && 'reflected' in raw && typeof raw.reflected === 'number') {
          setNotice('对不起，谢谢！本次未顺取成功，反被顺走 ' + raw.reflected + ' 挂号费。' + ('opponentNickname' in raw && typeof raw.opponentNickname === 'string' ? ' 对方：' + raw.opponentNickname : ''))
          void loadStatus()
          void loadItems()
          return
        }
        const round = normalizeShunResult(raw)
        if (round) {
          // 先持久化权威结果，再触发任何 React 渲染；展示阶段崩溃后刷新仍可恢复。
          saveSettledResult(round, sessionUserId)
          recordShunDiag('settled-saved', {
            requestId: idempotencyId, balanceUpdated: true, attemptsUpdated: true,
            inventoryUpdated: true, transactionConfirmed: true,
          })
          setMessage('')
          setNotice('')
          setStep('result')
          setResult(round)
          recordShunDiag('display', { requestId: idempotencyId, transactionConfirmed: true })
        } else {
          // 响应结构异常：不把已成功的操作显示为失败，给出静态中文提示。
          recordShunDiag('normalize-failed', { requestId: idempotencyId, transactionConfirmed: true })
          setResult(undefined)
          setNotice('顺取已完成，请刷新页面查看最新挂号费与次数。')
        }
        setBusy('')
        // 余额/次数/道具库存更新与记录刷新都在关键结果之后，失败只影响次要区域。
        void Promise.all([loadStatus(), loadItems(), loadRecords()])
          .then(() => recordShunDiag('records-refresh', { requestId: idempotencyId, recordsRefreshed: true }))
          .catch(() => recordShunDiag('records-refresh', { requestId: idempotencyId, recordsRefreshed: false }))
      } catch (error) {
        if (isRejectedRequest(error)) {
          requestId.current = null
          attemptItems.current = undefined
          savePending('attempt')
        }
        if (error instanceof RequestError && error.code === 'SHUN_CLOSED') void loadStatus()
        throw error
      } finally {
        window.clearTimeout(slowNotice.current)
        window.clearTimeout(slowNotice2.current)
      }
    })
  }
  /**
   * "No letter" and "close" both end in the ordinary notification.
   *
   * The request is idempotent server-side, and if it fails the server-side sweep
   * still delivers the plain notification, so a lost response can never leave
   * the victim unnotified.
   */
  async function sendPlain(continueTaking = false) {
    const round = result
    if (!round || lock.current || step === 'sending') return
    lock.current = true
    let notified = false
    setBusy('notify')
    setError('')
    try {
      await api<{ status: string }>(`round/${round.id}/notify`, {})
      notified = true
      setResult(undefined)
      setStep('result')
      setMessage('')
      // 还有次数时点「不留言」/右上角 X 不代表收工：不虚构「今日收工」。
      setNotice(continueTaking || status?.remaining ? '' : '今日收工，明天继续！')
      await Promise.all([loadStatus(), loadRecords()])
    } catch (error) {
      setError(error instanceof Error ? error.message : '通知发送失败，请重试。')
    } finally {
      lock.current = false
      setBusy('')
    }
    // setState 在异步函数末尾仍在同一次提交里：同步调用会读到旧闭包中的
    // busy/展示态并被守卫吞掉。放到下一个宏任务，让 setBusy('') 与结果弹窗
    // 关闭先真正提交，再进入同一个 startTake 安全入口。
    if (notified && continueTaking) window.setTimeout(() => { void startTake() }, 0)
  }
  /** Sends the letter, then plays the delivery animation — only after the server confirms. */
  async function sendLetter() {
    const round = result
    const content = message.trim()
    if (!round || lock.current || !content) return
    lock.current = true
    setBusy('letter')
    setError('')
    setStep('sending')
    try {
      const outcome = await api<{ status: string }>(`round/${round.id}/letter`, { message: content })
      if (outcome.status !== 'SENT_LETTER') throw new RequestError('本次通知已发送，无法再补充匿名留言。', 'ALREADY_NOTIFIED')
      // Close the native dialog now, not in the later effect: the browser
      // top layer would otherwise sit above the portalled skip button.
      // Closing here guarantees the skip button is clickable from the first
      // animation frame.
      closeDialogSafely(dialog.current)
      setStep('animate')
      await Promise.all([loadStatus(), loadRecords()])
    } catch (error) {
      if (error instanceof RequestError && error.code === 'ALREADY_NOTIFIED') {
        // The ordinary notice already went out (user or server sweep): the letter
        // can no longer be added, and saying "已送达" here would be a lie.
        setStep('expired')
        setError(error.message)
        await Promise.all([loadStatus(), loadRecords()])
      } else {
        setStep('write')
        setError(error instanceof Error ? error.message : '留言发送失败，请重试。')
      }
    } finally {
      lock.current = false
      setBusy('')
    }
  }
  /** Esc / 关闭: never lets a settled take stay unnotified. */
  function closeResultDisplay() {
    closeDialogSafely(dialog.current)
    setResult(undefined)
    setStep('result')
    setMessage('')
  }
  function closeResult() {
    if (busyRef.current || step === 'sending' || step === 'animate') return
    if (step === 'delivered' || step === 'expired' || !result) { closeResultDisplay(); return }
    // result / write 步骤：关闭前仍走普通通知，避免已结算的一笔无人告知。
    void sendPlain()
  }
  async function openCapture(id: string) {    const response = await api<Capture | { record: Round }>(`capture/${id}/start`, {})
    setSelected(undefined)
    setCaught(undefined)
    setCaptureStep('result')
    setCaptureMessage('')
    if ('record' in response) { setCaught(response.record); setCapture(undefined); return }
    setClockOffset(Date.parse(response.serverNow) - Date.now())
    setCapture({ id, data: response })
  }
  function closeLetter() {
    setLetter(undefined)
    setLetterError('')
  }
  /**
   * "前往调查" reuses the exact capture-preparation call the record list uses.
   * It only opens the suspect picker — never submits an answer — so the golden
   * window, attempt rules, ledger and idempotency stay untouched.
   */
  async function investigate() {
    if (!letter?.capturable) return
    // Use the record button's synchronous lock: two clicks before the disabled
    // state renders must not race each other or a start from the record row.
    await perform('start', async () => {
      setLetterBusy(true)
      setLetterError('')
      try {
        await openCapture(letter.roundId)
        closeLetter()
        // The existing picker can be below the fold on mobile.
        setPendingFocus(['shun-capture', 'shun-caught'])
      } catch (error) {
        if (error instanceof RequestError && (error.code === 'UNAVAILABLE' || error.code === 'NOT_FOUND')) {
          setLetter((current) => current && { ...current, capturable: false })
        }
        setLetterError(error instanceof Error ? error.message : '暂时无法打开调查，请重试。')
      } finally {
        setLetterBusy(false)
      }
    })
  }
  /**
   * 「查看调查结果」 from a capture note. Reuses the exact capture-preparation
   * call the record list uses: it only opens the suspect picker (or the settled
   * panel) and never submits an answer, so nothing about capture is replayed.
   */
  async function investigateCaptureLetter() {
    if (!captureLetterView || captureLetterBusy) return
    setCaptureLetterBusy(true)
    setCaptureLetterError('')
    try {
      await openCapture(captureLetterView.roundId)
      setCaptureLetterView(undefined)
      setPendingFocus(['shun-capture', 'shun-caught'])
    } catch (error) {
      if (error instanceof RequestError && (error.code === 'UNAVAILABLE' || error.code === 'NOT_FOUND')) {
        setCaptureLetterError(error.message)
      } else {
        setCaptureLetterError(error instanceof Error ? error.message : '暂时无法打开调查，请重试。')
      }
    } finally {
      setCaptureLetterBusy(false)
    }
  }
  /** Closes the settled letter and lands on its row in the record list. */
  function showRecord(roundId: string) {
    closeLetter()
    focusOnce.current = false
    setRecordFocus(roundId)
    setRecordFocusSide('in')
    setSide('in')
    setPendingFocus([side === 'in' ? `shun-record-${roundId}` : 'shun-records', 'shun-records'])
  }
  function confirmCapture() {
    if (!capture || selected === undefined) return
    const recordId = capture.id
    caughtRowIndex.current = Math.max(0, rows.findIndex(row => row.id === recordId))
    return perform('capture', async () => {
      // 结果面板就地展开在这一行下面：以该行做锚点，滚动位置保持不变。
      holdScrollPosition(`shun-record-${recordId}`)
      try {
        const outcome = await api<{ record: Round }>(`capture/${recordId}/guess`, { uid: selected, mode: capture.data.mode })
        window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } }))
        setCaught(outcome.record)
        setCaptureStep('result')
        setCaptureMessage('')
        setCapture(undefined)
        await Promise.all([loadStatus(), loadRecords()])
        // A letter opened earlier in this session must reflect the settlement
        // instead of keeping the pre-investigation anonymous heading.
        if (letter) await openLetter(letter.id, true)
      } catch (error) {
        if (error instanceof RequestError && error.code === 'MODE_CHANGED') await openCapture(capture.id)
        throw error
      }
    })
  }
  /**
   * Capture result: "no note" and "close" both end in the ordinary arrest
   * notice. The request is idempotent and the server sweep is the backstop, so
   * a lost response can never leave the caught actor unaware.
   */
  async function sendCapturePlain() {
    const round = caught
    if (!round || lock.current || captureStep === 'sending') return
    lock.current = true
    setBusy('capture-notify')
    setError('')
    try {
      await api<{ status: string }>(`round/${round.id}/captured`, {})
      setCaught(undefined)
      setCaptureStep('result')
      setCaptureMessage('')
      setNotice('已发送被抓通知。')
      await Promise.all([loadStatus(), loadRecords()])
    } catch (error) {
      setError(error instanceof Error ? error.message : '通知发送失败，请重试。')
    } finally {
      lock.current = false
      setBusy('')
    }
  }
  /** Sends the counter note, then plays the shared delivery animation. */
  async function sendCaptureLetter() {
    const round = caught
    const content = captureMessage.trim()
    if (!round || lock.current || !content) return
    lock.current = true
    setBusy('capture-letter')
    setError('')
    setCaptureStep('sending')
    try {
      const outcome = await api<{ status: string }>(`round/${round.id}/capture-letter`, { message: content })
      if (outcome.status !== 'SENT_LETTER') throw new RequestError('抓捕通知已发送，无法再补充留言。', 'ALREADY_NOTIFIED')
      setCaptureStep('animate')
      await Promise.all([loadStatus(), loadRecords()])
    } catch (error) {
      if (error instanceof RequestError && error.code === 'ALREADY_NOTIFIED') {
        // The ordinary arrest notice already went out: saying "已送达" for a
        // note that was never stored would be a lie.
        setCaptureStep('expired')
        setError(error.message)
        await Promise.all([loadStatus(), loadRecords()])
      } else {
        setCaptureStep('write')
        setError(error instanceof Error ? error.message : '留言发送失败，请重试。')
      }
    } finally {
      lock.current = false
      setBusy('')
    }
  }
  /** Esc / 关闭 on the capture result: never lets a settled capture go unnoticed. */
  function closeCaptureResult() {
    if (busy || captureStep === 'sending' || captureStep === 'animate') return
    const settled = !!caught && caught.result === 'SUCCESS'
    // Nothing left to notify when the note was already delivered, the notice
    // already expired, or the capture failed.
    if (!settled || captureStep === 'delivered' || captureStep === 'expired' || caught?.hasCaptureLetter) {
      setCaught(undefined)
      setCaptureStep('result')
      setCaptureMessage('')
      return
    }
    void sendCapturePlain()
  }
  useEffect(() => {
    const update = () => setPageVisible(document.visibilityState !== 'hidden')
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    const viewport = window.visualViewport
    const page = document.getElementById('shun-master-v5')
    if (!viewport || !page) return
    const sync = () => {
      const { height, offsetTop } = viewport
      const layoutHeight = window.innerHeight
      // Browser chrome and app transitions can report a small positive height,
      // too. Retain the last usable viewport (or the CSS defaults) so the overlay
      // never renders as a backdrop with only the dialog border.
      if (
        document.visibilityState === 'hidden' ||
        !Number.isFinite(height) || height < Math.min(280, layoutHeight * .55) ||
        !Number.isFinite(offsetTop) || !Number.isFinite(layoutHeight) ||
        offsetTop < 0 || offsetTop + height > layoutHeight + 16 || offsetTop > layoutHeight - Math.min(280, layoutHeight * .55)
      ) return
      page.style.setProperty('--shun-safe-height', height + 'px')
      page.style.setProperty('--shun-keyboard-gap', Math.max(0, layoutHeight - height - offsetTop) + 'px')
    }
    sync()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])
  const rows = list?.records ?? []
  const locatedRecord = list?.focused && !rows.some(row => row.id === list.focused?.id) ? list.focused : null
  // A confirmed result stays anchored at its old visual position until dismissed.
  // It is not part of the filter, count, or server pagination.
  const pinned = side === 'in' && caught && locatedRecord?.id !== caught.id && !rows.some(row => row.id === caught.id) ? caught : null
  const visibleChallenges = (side === 'in' ? list?.incomingChallenges : list?.outgoingChallenges) ?? []
  const shownRows = locatedRecord ? [locatedRecord, ...rows] : [...rows]
  if (pinned) shownRows.splice(caughtRowIndex.current, 0, pinned)
  const myTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' })
  const remaining = (deadline: string) => Math.max(0, Math.ceil((Date.parse(deadline) - (now ?? Date.now())) / 1000))
  const countdown = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  const messageLength = [...message.trim()].length
  // The letter is free: it must stay sendable even when this take used the last
  // daily attempt.
  const canSend = messageLength > 0 && messageLength <= MESSAGE_MAX && !busy
  // Same 60-character contract for the capture counter note.
  const captureLength = [...captureMessage.trim()].length
  const canSendCapture = captureLength > 0 && captureLength <= MESSAGE_MAX && !busy
  const captureExpired = !!capture && (capture.data.golden ?? capture.data.mode === 2) && remaining(capture.data.goldenUntil) === 0
  const investigation = (recordId: string | undefined) => <>
        {capture && capture.id === recordId && <section className={styles.capture} aria-label="抓捕追回" id="shun-capture" tabIndex={-1}>
          <header className={styles.captureMeta}><h2>{(capture.data.golden ?? capture.data.mode === 2) && remaining(capture.data.goldenUntil) > 0 ? `黄金抓捕期 · ${countdown(remaining(capture.data.goldenUntil))}` : '普通抓捕'}</h2><span>{captureExpired ? '黄金抓捕已结束' : capture.data.candidates.length + ' 位候选 EF'}</span></header>
          {rows.find(row => row.id === recordId)?.amount !== undefined && <p className={styles.captureAmount}>本次损失 <strong>{rows.find(row => row.id === recordId)?.amount} 挂号费</strong></p>}
          {(capture.data.golden ?? capture.data.mode === 2) && remaining(capture.data.goldenUntil) > 0 ? <progress className={styles.captureProgress} aria-label="黄金抓捕剩余时间" value={remaining(capture.data.goldenUntil)} max={Math.max(remaining(capture.data.goldenUntil), (status?.goldenMinutes || 10) * 60)} /> : null}
          {!captureExpired && <fieldset><legend>选择一位 EF</legend>{capture.data.candidates.map((person) => <label data-selected={person.uid === selected} key={person.uid}>
            <input type="radio" name="suspect" checked={person.uid === selected} onChange={() => setSelected(person.uid)} />
            <PersonLabel person={person} />
            <small>UID {formatUid(person.uid)}</small>
          </label>)}</fieldset>}
          {captureExpired ? <button type="button" disabled={!!busy} onClick={() => void perform('start', () => openCapture(capture.id))}>更新嫌疑人</button>
            : <button type="button" disabled={!!busy || selected === undefined} onClick={() => void confirmCapture()}>确认抓捕</button>}
          <button disabled={!!busy} onClick={() => setCapture(undefined)}>返回记录</button>
        </section>}
        {caught && caught.id === recordId && <div className={styles.result} data-shun-capture-feedback={captureStep === 'result'} data-shun-capture-outcome={caught.result === 'SUCCESS' ? 'success' : 'failed'} role="status" id="shun-caught" tabIndex={-1}>
          {caught.result !== 'SUCCESS' ? <>
            <strong>让 TA 溜了！</strong>
            <PersonLabel person={caught.person} link />
            <p>{caught.amount} 挂号费未追回</p>
            <div className={styles.stackedActions}>
              <button type="button" className={styles.wide} onClick={() => { setCaught(undefined); setCaptureStep('result') }}>返回记录</button>
            </div>
          </> : captureStep === 'delivered' || captureStep === 'expired' ? <>
            <strong>{captureStep === 'delivered' ? '留言已送达！✉️' : '本次通知已发送'}</strong>
            <p className={styles.letterSent}>{captureStep === 'delivered'
              ? '你的留言已经送给被抓到的 EF。'
              : '抓捕通知已经送达，无法再补充留言。'}</p>
            <div className={styles.tabs}>
              {/* Permanent opt-out removes every new take entry point, but the
                  already-settled capture note flow still completes. */}
              <button type="button" autoFocus
                disabled={!!busy || status?.optedOut || !status?.enabled || !status?.remaining || !openNow}
                onClick={() => { setCaught(undefined); setCaptureStep('result'); setCaptureMessage(''); void startTake() }}>
                {status?.optedOut ? '已退出顺大师' : !openNow ? '休息中 💤'
                  : status?.remaining ? '再顺一手' : '今日次数已用完'}
              </button>
              <button type="button" onClick={() => { setCaught(undefined); setCaptureStep('result'); setCaptureMessage('') }}>返回顺大师</button>
            </div>
          </> : captureStep === 'write' || captureStep === 'sending' ? <>
            <strong>给被抓到的 EF 留句话</strong>
            <PersonLabel person={caught.person} link />
            <p>成功追回 {caught.recovered} 挂号费{caught.bonusAwarded ? ` · 额外奖励 ${caught.bonusAwarded}` : ''}</p>
            <textarea aria-label="反击留言内容" placeholder="抓到你啦！有什么想对 TA 说的？" value={captureMessage} autoFocus
              onChange={(event) => {
                const next = event.target.value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
                setCaptureMessage([...next].slice(0, MESSAGE_MAX).join(''))
              }} />
            <div className={styles.composeMeta}><span>{captureLength}/{MESSAGE_MAX}</span><span>这条留言会署名</span></div>
            <div className={styles.composeActions}>
              <button type="button" className={`${styles.primary} ${styles.wide}`} disabled={!canSendCapture || captureStep === 'sending'}
                onClick={() => void sendCaptureLetter()}>{captureStep === 'sending' ? '发送中…' : '发送留言'}</button>
              <button type="button" disabled={!!busy || captureStep === 'sending'}
                onClick={() => { setError(''); setCaptureStep('result') }}>返回</button>
              <button type="button" disabled={!!busy || captureStep === 'sending'} onClick={closeCaptureResult}>关闭</button>
            </div>
          </> : <>
            <strong>抓到你啦！</strong>
            <PersonLabel person={caught.person} link />
            <p>成功追回 {caught.recovered} 挂号费</p>
            {!!caught.bonusAwarded && <div className={styles.bonus} data-shun-bonus>
              <strong>意外惊喜！🎉</strong>
              <p>额外获得 {caught.bonusAwarded} 挂号费！</p>
              <p>本次共获得 {caught.recovered + caught.bonusAwarded} 挂号费</p>
            </div>}
            {caught.hasCaptureLetter && <p className={styles.letterSent}>你已经给 TA 留过一句话，无法再补充。</p>}
            <div className={styles.composeActions}>
              {!caught.hasCaptureLetter && <>
                <button type="button" className={`${styles.primary} ${styles.wide}`} disabled={!!busy}
                  onClick={() => { setError(''); setCaptureStep('write') }}>给 TA 留句话</button>
                <button type="button" disabled={!!busy} onClick={() => void sendCapturePlain()}>
                  {busy === 'capture-notify' ? '发送中…' : '不留言'}
                </button>
              </>}
              <button type="button" className={caught.hasCaptureLetter ? styles.wide : undefined} disabled={!!busy} onClick={closeCaptureResult}>关闭</button>
            </div>
          </>}
        </div>}
  </>
  return <main id="shun-master-v5" data-shun-christmas-v4={christmasV4 || undefined} className={styles.page + ' ' + styles.pageV5 + ' ' + styles.pageV3} data-shun-visible={pageVisible}>
    {/* 标题区从首屏就固定左对齐，右侧动作位始终存在，加载中只显示固定宽度占位，
        避免库存回来后标题从居中跳到左侧。 */}
    <header className={styles.heading}>
      <ShunMasterLogo size={38} />
      <div className={styles.headingText}><h1>顺大师</h1><p>顺手一牵，缘分随天。</p></div>
      <div className={styles.headingAction}>
        {box?.enabled
          ? <button type="button" className={styles.itemToggle} onClick={() => { setBoxItem(undefined); setBoxError(''); setBoxOpen(true); void loadItems() }}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 9l1.6-4h14.8L21 9M12 9v12M9.5 5.5 10 9M14.5 5.5 14 9" />
            </svg>
            <span className={styles.itemToggleText}>百宝箱 · {box.total}</span>
            {newItems && <span className={styles.itemDot} aria-label="有新道具" />}
          </button>
          : box === undefined
            // 数据未返回：占位与真实按钮同宽，且不显示库存 0。
            ? <span className={styles.itemToggleSkeleton} aria-label="百宝箱加载中" role="status" />
            : null}
      </div>
    </header>
    {defenseLetterId && <ShunDefenseLetter key={defenseLetterId} id={defenseLetterId} onClose={() => {
      setDefenseLetterId(undefined)
      const url = new URL(window.location.href)
      url.searchParams.delete('defense')
      window.history.replaceState(window.history.state, '', url)
    }} />}
    {challengeId && <ShunChallengeLetter key={challengeId} id={challengeId}
      onResult={() => { window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } })); void loadStatus(); void loadItems(); void loadRecords() }}
      onClose={() => {
        setChallengeId(undefined)
          void loadRecords()
        const url = new URL(window.location.href)
        url.searchParams.delete('challenge')
        window.history.replaceState(window.history.state, '', url)
      }} />}
    {box?.enabled && <ShunItemBox box={box} open={boxOpen} initialItemCode={boxItem} busy={!!busy} errorMessage={boxError} delivery={delivery}
      onClose={() => { setBoxOpen(false); setDelivery(undefined); setBoxError('') }}
      onPackReceipt={(receipt) => {
        const inventory = new Map(receipt.inventory.map((row) => [row.code, row]))
        // The receipt confirms the transaction; read both wallet fields again as one snapshot.
        void loadStatus()
        window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } }))
        setBox((current) => {
          if (!current?.enabled) return current
          const items = current.items.map((item) => {
            const row = inventory.get(item.code)
            return row ? { ...item, available: row.available, pending: row.pending } : { ...item, available: 0, pending: 0 }
          })
          return { ...current, items, packOffer: current.packOffer ? { ...current.packOffer, quota: receipt.quota } : current.packOffer, total: items.reduce((sum, row) => sum + row.available + row.pending, 0) }
        })
      }}
      onDeliveryDone={() => { setDelivery(undefined); setBoxError('') }}
      onChallengeStarted={(id) => {
        window.dispatchEvent(new CustomEvent('user:points-updated', { detail: { source: 'shun-master' } }))
        setBoxOpen(false)
        setChallengeId(id)
        void loadRecords()
        void loadStatus()
        void loadItems()
      }}
      onUse={submitBoxItem}
        onCombine={() => {
          setBoxOpen(false)
          setSelectedCodes(['DOUBLE_AMOUNT', 'EXTRA_SUSPECT'])
          setPickMode('items')
          setPickOpen(true)
        }}
        onTarget={(friendId) => { setBoxOpen(false); void attempt(friendId, [...pendingAttack.map((item) => item.code), 'TARGET_FRIEND']) }} />}
    {error && <p className={styles.alert} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <div className={styles.columns}>
      <section className={styles.panel + ' ' + styles.gamePanel} data-matching={busy === 'animation' || busy === 'attempt'} aria-label="顺一手">
        <div className={styles.gameArt}><ShunMasterArt christmas={christmasV4} />{christmasV4 && <div className={styles.christmasScenery} data-shun-christmas-scenery aria-hidden="true" />}</div>
        <div className={styles.gameControls}>
        {guest && <Link href="/login?callbackUrl=%2Fshun-master">登录参与顺大师</Link>}
        {!guest && !status && <button onClick={() => void loadStatus()}>刷新状态</button>}
        {status && <>
          <dl className={styles.balanceSummary}>
            <div><dt>我的挂号费</dt><dd className={String(status.balance).length >= 8 ? styles.longBalance : undefined}><svg className={styles.coin} data-shun-balance-icon aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#9b6a2d" strokeWidth="1.7"><circle cx="12" cy="12" r="10" /><path d="M9 12h6m-3-3v6" strokeLinecap="round" /></svg>{balanceFormatter.format(status.balance)}</dd>{Boolean(status.heldBalance) && <dd className={styles.heldBalance} aria-label="待结算冻结金额及总资产">冻结 {balanceFormatter.format(status.heldBalance!)} · 总资产 {balanceFormatter.format(status.balance + status.heldBalance!)}</dd>}</div>
          </dl>
          <dl className={styles.stats} aria-label="今日次数">
            <div><dt>普通剩余</dt><dd>{status.ordinaryRemaining ?? status.remaining}</dd></div>
            {typeof status.extraRemaining === 'number' && <div><dt>额外机会</dt><dd>{status.extraRemaining}</dd></div>}
            <div><dt>今日被顺</dt><dd>{status.received}</dd></div>
          </dl>
          {status.optedOut ? <p className={styles.optedOut} role="status">
            <strong>你已永久退出顺大师</strong>
            <span>今后你不会再被顺取挂号费，也无法继续顺取其他 EF。</span>
          </p> : !status.enabled ? <p>顺大师暂未开放，敬请期待。</p> : <>
            {/* 休息提示：标题与两行说明全部来自服务端配置，后台改时间即时生效。 */}
            {!openNow && openHours && <section className={styles.closed} role="status" aria-live="polite">
              <strong>{SHUN_CLOSED_TITLE}</strong>
              <p>{shunOpenHoursHint(openHours)}</p>
              <p className={styles.hours}>{shunOpenHoursLine(openHours)}</p>
            </section>}
            {/* 只控制普通顺取是否弹道具窗；百宝箱与任何主动使用道具都不受影响。 */}
            <label className={styles.skipItems} onClick={(event) => {
              // label 的默认激活会「聚焦并滚动到」关联控件。指针点击时取消它，
              // 由组件自己切换；键盘空格产生的 click 来自 input 本身，不能重复切换。
              if ((event.target as HTMLElement).closest('input')) return
              event.preventDefault()
              toggleSkipItems()
            }}>
              <input type="checkbox" checked={skipItems} onChange={toggleSkipItems} />
              {/* 可见方框与原生 input 分离：全站黑夜主题会用 !important 重绘 input 背景。 */}
              <span className={styles.skipBox} aria-hidden="true" />
              <span className={styles.skipLabel}>不使用道具</span>
            </label>
            <button className={styles.primary} data-shun-christmas-cta={christmasV4 || undefined} disabled={!!busy || !status.remaining || !openNow} onClick={() => void startTake()}>
              {(busy === 'animation' || busy === 'attempt') ? <span role="status" className={styles.searchMotion}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg>看看哪个 EF 这么幸运…</span>
                : !openNow ? '休息中 💤' : status.remaining ? '顺一手' : '今日收工，明天继续！'}
            </button>
          </>}
        </>}
        {box?.enabled && box.items.some(item => item.pending > 0) && <p className={styles.activeItems} role="status">
          已激活：{box.items.filter(item => item.pending > 0).map(item => item.name + (item.code === 'DOUBLE_AMOUNT' ? ' ×2' : '')).join(' · ')}
        </p>}
        {status?.todayLedger && <section className={styles.dailyLedger} aria-labelledby="shun-today-ledger"><h2 id="shun-today-ledger">今日收支</h2>
          <dl><div><dt>顺取收益</dt><dd>+{status.todayLedger.taken}</dd></div><div><dt>被顺损失</dt><dd>−{status.todayLedger.lost}</dd></div><div><dt>追回挂号费</dt><dd>+{status.todayLedger.recovered}</dd></div></dl>
        </section>}
        <details><summary>玩法说明</summary>
          {typeof status?.ordinaryUsed === 'number' && <p>今日已使用 {status.ordinaryUsed} 次普通顺取机会。</p>}
          <h2>顺大师 · 玩法说明</h2>
          <p>顺一手，缘分随天。</p>
          <p>每天有 {status?.attempts ?? 7} 次「顺一手」的机会，每次随机顺走一位幸运 EF 的 1–7 挂号费。每位用户每日最多被普通顺取 {status?.victimCap ?? 4} 次，另可被任我顺顺取 1 次。普通顺取与所有道具造成的被顺结果，每人每日合计最多 {status?.totalVictimCap ?? 7} 次。</p>
          <p>任我顺、碌卡、十面埋伏可同时使用，效果叠加生效。</p>
          <p>被顺走挂号费后，你会收到站内通知，并获得一次抓捕机会。</p>
          <p>{status?.goldenMinutes ?? 10} 分钟内抓捕：二选一。</p>
          <p>超过 {status?.goldenMinutes ?? 10} 分钟：三选一。</p>
          <p>猜中即可追回被顺走的挂号费，猜错则无法追回。</p>
          <p>每日机会于北京时间 00:00 重置。</p>
          {openHours && <p>{shunOpenHoursHelp(openHours)}</p>}
          <div className={styles.optOutArea}>
            {status?.optedOut
              ? <p className={styles.optOutDone}>你已永久退出顺大师，无法重新加入。</p>
              : <>
                <p>不想参与顺大师？</p>
                <p>你可以选择永久退出，退出后无法重新加入。</p>
                <button type="button" className={styles.optOutLink} onClick={() => { setOptOutAck(false); setOptOutOpen(true) }}>永久退出顺大师</button>
              </>}
          </div>
        </details>
        </div>
      </section>
      <ShunLocalBoundary label="records" resetKey={recordKey}
        fallback={<section className={styles.panel} aria-label="历史记录"><p>记录暂时无法显示，其他功能不受影响。</p></section>}>
      {status && <section className={styles.panel + ' ' + styles.recordsPanel} aria-label="历史记录" id="shun-records" tabIndex={-1}
        ref={recordsPanel} style={recordsMinHeight ? { minHeight: recordsMinHeight } : undefined}>
        <div className={styles.tabs} aria-label="记录类别">
          <button aria-pressed={side === 'out'} onClick={() => { if (side === 'out') return; reserveRecordViewport(); setRecordFocus(undefined); setSide('out'); setCapture(undefined); setCaught(undefined); setCaptureStep('result'); setCaptureMessage('') }}>我顺了谁</button>
          <button aria-pressed={side === 'in'} onClick={() => { if (side === 'in') return; reserveRecordViewport(); setRecordFocus(undefined); setSide('in'); setCapture(undefined); setCaught(undefined); setCaptureStep('result'); setCaptureMessage('') }}>谁顺了我</button>
        </div>
        {side === 'in' ? <div className={styles.tabs + ' ' + styles.investigationFilters} aria-label="调查状态">
          {(['uninvestigated', 'investigated'] as const).map(filter => <button type="button" key={filter}
            aria-pressed={investigationFilter === filter} onClick={() => { if (investigationFilter === filter) return; reserveRecordViewport(); setRecordFocus(undefined); setInvestigationFilter(filter); setCapture(undefined) }}>
            {filter === 'uninvestigated' ? '未调查' : '已调查'}
          </button>)}
        </div> : <div className={styles.recordDate} aria-live="polite">
          {list?.day && <strong>{list.day === list.today ? '今日记录' : '历史记录'} · {formatRecordDay(list.day, list.day === list.today)}</strong>}
          {recordDay && <button type="button" onClick={() => { reserveRecordViewport(); setRecordDay(null); setOutPage(1); setRecordFocus(undefined) }}>返回今日</button>}
        </div>}
        {!!visibleChallenges.length && <section aria-label={side === 'in' ? '收到的专属挑战' : '发出的专属挑战'}>
          {visibleChallenges.map(row => <article className={styles.record} key={row.id}>
            <div className={styles.transactionTop}>
              <div className={styles.transactionIdentity}>
                <strong>{row.kind === 'TRUST' ? '信任挑战' : '猜情寻挑战'}</strong>
                {row.opponentNickname && <span>对方：{row.opponentNickname}</span>}
                <time dateTime={row.createdAt}>{formatRecordTime(row.createdAt)}</time>
              </div>
              <span>{row.status === 'WAITING' ? (remaining(row.expiresAt) === 0 ? '等待超时结算' : row.answered ? '等待对方选择' : '待选择')
                : row.status === 'SETTLED' ? '已结算' : row.status === 'TIMED_OUT' ? '超时结算' : '已结束'}</span>
            </div>
            <button type="button" onClick={() => setChallengeId(row.id)}>查看挑战来信</button>
          </article>)}
        </section>}
        {shownRows.map((row) => <article className={styles.record} key={row.id} id={`shun-record-${row.id}`} tabIndex={-1}>
          <div className={styles.transactionTop}>
            <div className={styles.transactionIdentity}>
              {locatedRecord?.id === row.id && <span className={styles.locatedRecord}>通知定位 · 不计入本页</span>}
              {pinned?.id === row.id && <span className={styles.locatedRecord}>本次调查结果 · 不计入本页</span>}
              <PersonLabel person={row.person} link />
              <time title={formatShunTime(myTime, row.createdAt)} dateTime={row.createdAt}>{formatRecordTime(row.createdAt)}</time>
            </div>
            <strong className={styles.transactionAmount}>{side === 'in' ? '−' : '+'}{row.amount} 挂号费</strong>
          </div>
          {row.recordKind === 'REVENGE' ? <p>最佳损友 · {side === 'out' ? '反击成功' : '被反击 · 无需调查'}</p> : <>
          {row.result && <p>{row.result === 'SUCCESS' ? `已追回 ${row.recovered} 挂号费` : '抓捕失败 · 未追回'}</p>}
          {side === 'in' && row.hasLetter && (
            // Re-read entry: the letter is fetched again from the recipient-only
            // endpoint, so it stays available without replaying the delivery
            // animation and without depending on the notification row.
            <button disabled={!!busy} onClick={(event) => { const opener = event.currentTarget; void perform('letter', () => openLetter(row.id, true, opener)) }}>查看神秘来信</button>
          )}
          {side === 'in' && !row.result && (row.canCapture ? <>
            {remaining(row.goldenUntil) > 0 && <span>黄金抓捕期 · {countdown(remaining(row.goldenUntil))}</span>}
            <button disabled={!!busy} onClick={() => capture?.id === row.id ? setCapture(undefined) : void perform('start', () => openCapture(row.id))}>{capture?.id === row.id ? '收起调查' : '立即调查'}</button>
          </> : <p>可用嫌疑人不足，本次不可抓捕。</p>)}
          {row.itemOutcomes?.map((effect) => <p key={effect.code} data-shun-effect={effect.code} role="status">
            {effect.code === 'RETRY_CAPTURE' ? `时光倒流 · 已追回 ${effect.amount} 挂号费` : `最佳损友 · 反击 ${effect.amount} 挂号费`}
          </p>)}
          {side === 'in' && row.result === 'FAILED' && !row.itemOutcomes?.some(({ code }) => code === 'RETRY_CAPTURE') && usableItem('RETRY_CAPTURE') &&
            <button type="button" disabled={!!busy} onClick={() => void submitBoxItem(`capture/${row.id}/retry-item`)}>使用时光倒流</button>}
          {side === 'in' && (row.result === 'SUCCESS' || row.itemOutcomes?.some(({ code }) => code === 'RETRY_CAPTURE')) &&
            !row.itemOutcomes?.some(({ code }) => code === 'REVENGE') && usableItem('REVENGE') &&
            <button type="button" disabled={!!busy} onClick={() => void submitBoxItem(`capture/${row.id}/revenge-item`)}>使用最佳损友</button>}
          {investigation(row.id)}
          </>}
        </article>)}
        {![capture?.id, caught?.id].some((id) => id && shownRows.some((row) => row.id === id)) && investigation(capture?.id ?? caught?.id)}
        {loading && <p role="status">记录加载中…</p>}
        {recordError && <p role="alert">{recordError} <button onClick={() => void loadRecords()}>重试</button></p>}
        {list && !rows.length && !visibleChallenges.length && !loading && <p>{side === 'out' ? (recordDay ? '这一天没有顺取记录。' : '今日暂无顺取记录。')
          : investigationFilter === 'uninvestigated' ? '暂时没有需要调查的记录。' : '暂无已调查记录。'}</p>}
        {list && <nav className={styles.recordPager} aria-label="记录分页">
          <button type="button" disabled={loading || (side === 'out' ? !list.previousDate : (list.page || 1) <= 1)}
            onClick={() => {
              reserveRecordViewport()
              setRecordFocus(undefined)
              if (side === 'out' && list.previousDate) { setRecordDay(list.previousDate === list.today ? null : list.previousDate); setOutPage(page => Math.max(1, page - 1)) }
              if (side === 'in') setInvestigationPages(pages => ({ ...pages, [investigationFilter]: Math.max(1, (list.page || 1) - 1) }))
            }}>上一页</button>
          <span>{side === 'out' ? '第 ' + outPage + ' 页' : (list.page || 1) + ' / ' + (list.maxPage || 1)}</span>
          <button type="button" disabled={loading || (side === 'out' ? !list.nextDate : (list.page || 1) >= (list.maxPage || 1))}
            onClick={() => {
              reserveRecordViewport()
              setRecordFocus(undefined)
              if (side === 'out' && list.nextDate) { setRecordDay(list.nextDate); setOutPage(page => page + 1) }
              if (side === 'in') setInvestigationPages(pages => ({ ...pages, [investigationFilter]: (list.page || 1) + 1 }))
            }}>下一页</button>
        </nav>}
      </section>}
      </ShunLocalBoundary>
    </div>
    <dialog ref={dialog} className={styles.modal} aria-labelledby="shun-result-title"
      onCancel={(event) => { event.preventDefault(); closeResult() }}>
      <ShunLocalBoundary label="result" resetKey={result?.id}
        fallback={<div className={styles.modalBody}>
          <div className={styles.modalHead}>
            <h2 id="shun-result-title">顺取已完成</h2>
            <button type="button" className={styles.modalClose} aria-label="关闭百宝箱结果" onClick={closeResultDisplay}>×</button>
          </div>
          <p>已获得 {result?.amount ?? 0} 挂号费</p>
          <button type="button" onClick={closeResultDisplay}>关闭</button>
        </div>}>
      {result && <div className={styles.modalBody} data-shun-outcome={step === 'result' ? 'confirmed' : undefined}>
        {/* X 属于弹窗外壳，不随步骤条件渲染：留言成功页也必须能随时退出。 */}
        <div className={styles.modalHead}>
          <h2 id="shun-result-title">{step === 'delivered' ? '留言成功！'
            : step === 'expired' ? '本次通知已发送'
              : step === 'write' || step === 'sending' ? '给 TA 留一句匿名的话' : '顺走啦！'}</h2>
          <button type="button" className={styles.modalClose} aria-label="关闭并结束本次顺取"
            disabled={!!busy || step === 'sending' || step === 'animate'} onClick={() => closeResult()}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {step === 'delivered' || step === 'expired' ? <>
          {step === 'expired' && <p className={styles.letterSent}>普通通知已经送达，无法再补充匿名留言。</p>}
          {status?.remaining && status.enabled && openNow ? <div className={styles.resultActions}>
            <button type="button" className={styles.primary} disabled={!!busy} onClick={() => void startTake()}>再顺一手</button>
            <button type="button" disabled={!!busy} onClick={closeResultDisplay}>关闭</button>
          </div> : <>
            <p>{status?.remaining ? '当前暂不可顺取。' : '今日收工，明天继续！'}</p>
            <div className={styles.stackedActions}>
              <button type="button" onClick={closeResultDisplay}>关闭</button>
            </div>
          </>}
        </> : <>
          <PersonLabel person={result.person} link />
          {result.person && <p className={styles.uid}>UID {formatUid(result.person.uid)}</p>}
          {step === 'write' || step === 'sending' ? <>
            <textarea aria-label="匿名留言内容" placeholder="写下一句只有 TA 才能看到的话……" value={message} autoFocus
              onChange={(event) => {
                const next = event.target.value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
                setMessage([...next].slice(0, MESSAGE_MAX).join(''))
              }} />
            <div className={styles.composeMeta}><span>{messageLength}/{MESSAGE_MAX}</span><span>TA 不会知道是你</span></div>
            <div className={styles.composeActions}>
              <button type="button" className={`${styles.primary} ${styles.wide}`} disabled={!canSend || step === 'sending'}
                onClick={() => void sendLetter()}>{step === 'sending' ? '发送中…' : '发送匿名留言'}</button>
              <button type="button" disabled={!!busy || step === 'sending'} onClick={() => { setError(''); setStep('result') }}>取消留言</button>
            </div>
          </> : <>
            <strong className={styles.resultAmount} data-shun-doubled={result.usedItems?.some(item => item.code === 'DOUBLE_AMOUNT')}>+{result.amount} 挂号费</strong>
            {!!result.cardSubsidy && <p className={styles.resultNext}>顺取收益 +{result.takenAmount} · 碌卡补贴 +{result.cardSubsidy}</p>}
            {typeof status?.remaining === 'number' && <p className={styles.resultNext}>今日还可顺 {status.remaining} 次</p>}
            {!!result.usedItems?.length && <div className={styles.usedItems} aria-label="已使用道具">
              <span>已使用道具</span>
              {result.usedItems.map((item) => <span key={item.code}>{item.name}</span>)}
            </div>}
            <div className={styles.resultActions}>
              <button type="button" className={styles.primary} disabled={!!busy}
                onClick={() => { setError(''); setStep('write') }}>匿名留言</button>
              <button type="button" disabled={!!busy} onClick={() => void sendPlain(Boolean(status?.remaining))}>{busy === 'notify' ? '发送中…' : status?.remaining ? '不留言并再顺一手' : '不留言'}</button>
            </div>
          </>}
        </>}
      </div>}
      </ShunLocalBoundary>
    </dialog>
    {/* V4.2.4 顺取前道具选择：多层弹窗均不消耗道具与次数。 */}
    {pickOpen && <div className={styles.optOutOverlay} role="dialog" aria-modal="true" aria-labelledby="shun-pick-title">
      <div className={styles.pickCard} data-mode={pickMode}>
        <header className={styles.pickHeader}>
          <h2 id="shun-pick-title">{pickMode === 'choose' ? '要使用道具吗？'
            : pickMode === 'items' ? '选择本次使用的道具' : '任我顺 · 选择好友'}</h2>
          <button type="button" className={styles.dialogClose} aria-label="关闭" disabled={!!busy} onClick={closePick}>×</button>
        </header>
        {pickError && <p role="alert">{pickError}</p>}
        {pickMode === 'choose' && <>
          <p>选择道具，让这一次顺取更有意思。</p>
          <div className={styles.tabs}>
            <button type="button" className={styles.primary} disabled={!!busy} onClick={() => setPickMode('items')}>使用道具</button>
            <button type="button" disabled={!!busy} onClick={() => { closePick(); void attempt(undefined, []) }}>不使用道具</button>
          </div>
        </>}
        {pickMode === 'items' && <>
          <p>可同时选择多种道具，效果将叠加生效。</p>
          {!!pendingAttack.length && <div className={styles.pendingRow}>
            <span>待生效：{pendingAttack.map((item) => selectedName(item.code)).join('、')}</span>
            <button type="button" className={styles.optOutLink} disabled={!!busy}
              onClick={() => void cancelAllPending()}>全部取消</button>
          </div>}
          <ul className={styles.multiItems}>
            {takeItems.map((item) => {
              const checked = selectedCodes.includes(item.code)
              return <li key={item.code}>
                <button type="button" aria-pressed={checked} className={checked ? styles.itemSelected : undefined}
                  disabled={!!busy || item.available < 1} onClick={() => setSelectedCodes((previous) =>
                    checked ? previous.filter((code) => code !== item.code) : [...previous, item.code])}>
                  <span className={styles.multiIcon} aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <path d={item.icon} />
                    </svg>
                  </span>
                  <span className={styles.multiBody}>
                    <strong>{item.name} <em>×{item.available}</em></strong>
                    <small>{item.rarity} · {item.description}</small>
                  </span>
                  <span className={styles.multiCheck} aria-hidden="true">{checked ? '✓' : ''}</span>
                </button>
              </li>
            })}
          </ul>
          {!takeItems.length && <p>当前没有可用于本次顺取的道具。</p>}
          <div className={styles.effectPreview}>
            <strong>本次顺取效果</strong>
            {previewLines.length ? previewLines.map((line) => <span key={line}>{line}</span>)
              : <span>普通顺取，不使用道具。</span>}
            <small>已选择{selectedCodes.length}种道具</small>
          </div>
          <div className={styles.pickFooter}>
            <button type="button" disabled={!!busy} onClick={() => setPickMode('choose')}>返回</button>
            <button type="button" className={styles.primary} disabled={!!busy || !selectedCodes.length} onClick={confirmSelection}>
              {selectedCodes.includes('TARGET_FRIEND') ? '选择好友' : '确认使用并顺取'}
            </button>
          </div>
        </>}
        {pickMode === 'friends' && <>
          <p>仅显示当前可顺取的好友。未出现的好友可能已达到今日被顺取上限。</p>
          {selectedCodes.length > 1 && <div className={styles.comboSummary}>
            已选道具：{selectedCodes.map((code) => selectedName(code)).join('、')}
          </div>}
          <input className={styles.friendSearch} aria-label="搜索好友" value={friendQuery}
            placeholder="搜索昵称、UID、好友ID或备注" onChange={(event) => setFriendQuery(event.target.value)} />
          <ul className={styles.friendList}>
            {pickFriends?.map((friend) => {
              const avatar = publicImageUrl(friend.avatarUrl)
              const active = friendSelected === friend.id
              return <li key={friend.id}>
                <button type="button" aria-pressed={active} className={active ? styles.friendActive : undefined}
                  onClick={() => setFriendSelected(friend.id)}>
                  <SafeAvatar src={avatar} name={friend.displayName} uid={friend.uid} className={styles.friendAvatar} />
                  <span className={styles.friendMeta}>
                    <strong>{friend.displayName}</strong>
                    <small>UID {formatUid(friend.uid)}{friend.remark ? ` · ${friend.remark}` : ''}</small>
                  </span>
                  <span className={styles.friendCheck} aria-hidden="true">{active ? '✓' : ''}</span>
                </button>
              </li>
            })}
          </ul>
          {friendLoading && <p role="status">好友加载中…</p>}
          {pickFriends && !pickFriends.length && !friendLoading && <p role="status">
            {friendQuery ? '没有找到符合条件的好友。' : '暂时没有可顺取的好友，稍后再来看看吧。'}
          </p>}
          {friendCursor && !friendLoading && <button type="button" disabled={!!busy}
            onClick={() => void loadPickFriends(friendRequest.current, true)}>加载更多（共 {friendTotal} 位）</button>}
          <div className={styles.pickFooter}>
            <button type="button" disabled={!!busy} onClick={() => setPickMode('items')}>返回</button>
            <button type="button" className={styles.primary} disabled={!!busy || !friendSelected} onClick={confirmFriend}>确认顺取</button>
          </div>
        </>}
      </div>
    </div>}
    {step === 'animate' && <SendAnonymousLetter message={message.trim()} onComplete={() => {
      // The letter is already stored: the animation only reveals the result.
      setStep('delivered')
      setMessage('')
    }} />}
    {/* Capture counter note: the very same component, CSS timeline and skip
        button — only the accessible label differs. */}
    {captureStep === 'animate' && caught && <SendAnonymousLetter variant="capture" message={captureMessage.trim()} onComplete={() => {
      // The note is already stored: the animation only reveals the result.
      setCaptureStep('delivered')
      setCaptureMessage('')
    }} />}
    {letter && <AnonymousLetter letter={letter} busy={letterBusy} error={letterError} instant={letterInstant}
      onInvestigate={() => void investigate()} onClose={closeLetter} restoreFocusTo={letterOpenerRef.current}
      onShowRecord={() => showRecord(letter.roundId)} />}
    {captureLetterView && <CaptureLetter letter={captureLetterView} busy={captureLetterBusy} error={captureLetterError}
      onInvestigate={() => void investigateCaptureLetter()} onClose={() => { setCaptureLetterView(undefined); setCaptureLetterError('') }} />}
    {optOutOpen && <div className={styles.optOutOverlay} role="dialog" aria-modal="true" aria-labelledby="opt-out-title">
      <div className={styles.optOutCard}>
        <h2 id="opt-out-title">确定永久退出顺大师？</h2>
        <p>退出后，你将无法再顺取其他 EF 的挂号费，也不会再被其他 EF 顺取。退出前的游戏记录和挂号费结算均会保留。</p>
        <p className={styles.optOutWarning}>此操作永久生效，确认后无法重新加入。</p>
        <label className={styles.optOutAck}>
          <input type="checkbox" checked={optOutAck} onChange={(event) => setOptOutAck(event.target.checked)} />
          <span>我已了解，永久退出后无法重新加入。</span>
        </label>
        <div className={styles.tabs}>
          <button type="button" onClick={() => { setOptOutOpen(false); setOptOutAck(false) }} disabled={busy === 'opt-out'}>取消</button>
          <button type="button" className={styles.primary} disabled={!optOutAck || busy === 'opt-out'} onClick={() => void confirmOptOut()}>
            {busy === 'opt-out' ? '处理中…' : '确认永久退出'}
          </button>
        </div>
      </div>
    </div>}
  </main>
}
