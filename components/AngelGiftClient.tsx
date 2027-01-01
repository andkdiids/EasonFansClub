'use client'

import { usePopupBlocker } from '@/components/PopupPriority'

import Image from 'next/image'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { AngelGiftCdCabinet, AngelGiftCdStage, CdDeckDisc, CdPrizeArt, CdPrizeDetails, CdResultCaseFace, CdResultJewel, type CdDeckInteraction, type CdInspectSelection } from '@/components/AngelGiftCdStage'
import { createCdAudio } from '@/components/angel-gift-cd-audio'
import { DEFAULT_CD_THEME, isVisibleCdPrize, isHiddenCdBadge, cdPrizeTierLabel, type CdPrize, type CdShelfTheme } from '@/lib/angel-gift-cd'
import cdStyles from './angelGiftCd.module.css'
import AngelGiftCdDeck, { useCdDeckTray } from './AngelGiftCdDeck'
import { useAngelGiftCdDrag } from './useAngelGiftCdDrag'
import { useCdMusicHost } from './CdMusicRoot'
import { AngelGiftRankingEntries } from './AngelGiftRankingEntries'

type GiftPhase = 'waiting' | 'revealing'
const CD_SOUND_KEY = 'angel-gift:cd-sound:v1'

function toCdDraw(draw: PharmacyDrawView): CdPrize {
  return {
    id: draw.id, playbackPrizeId:draw.playbackPrizeId, title: draw.prizeName, type: draw.prizeType, rewardAmount: draw.rewardAmount,
    image: draw.badge?.imageUrl, badgeId: draw.badge?.id, motion: draw.badge?.motion, serial: draw.badge?.serial,
    rarity: draw.animationRarity ?? 'white', isHiddenBadge: ('isHiddenBadge' in draw && draw.isHiddenBadge === true) || undefined,
  }
}
import styles from './angelGiftV3.module.css'
import type { PharmacyDrawView, PharmacyHistoryItem, PharmacyPageData } from '@/lib/pharmacy'

// Render only the server's already-authorized projection, never derive odds or
// reveal unavailable prizes from the cabinet, draw history, or a preview.
export function PublishedProbabilityPanel({ campaign }: { campaign: PharmacyPageData['campaign'] }) {
  if (!campaign || campaign.status !== 'ACTIVE' || campaign.probabilityPublic !== true) return null
  const prizes = campaign.prizes.filter(prize =>
    prize.badge?.locked !== true && typeof prize.probability === 'number' &&
    Number.isFinite(prize.probability) && prize.probability >= 0 && prize.probability <= 100)
  if (!prizes.length) return null
  return <details key={campaign.id} className="angel-gift-panel" data-published-probabilities="">
    <summary className="angel-gift-panel-heading" style={{cursor:'pointer'}}>
      <strong>公開概率</strong><span>查看各獎品概率</span>
    </summary>
    <ul className={styles.prizeRows} aria-label="已公開獎品概率">{prizes.map(prize =>
      <li key={prize.id}><span>{prize.name}</span><strong>{prize.probability!.toLocaleString('zh-CN',{maximumFractionDigits:4,useGrouping:false})}%</strong></li>
    )}</ul>
  </details>
}

import { ALLOWED_PHARMACY_DRAW_COUNTS, calculateAvailablePharmacyDraws, type PharmacyDrawCount } from '@/lib/pharmacy-draw-options'
import { getAngelGiftDrawConfirmationStorageKey, getAngelGiftShanghaiDateKey, shouldConfirmAngelGiftDraw } from '@/lib/angel-gift-draw-confirmation'
import { createUUID } from '@/lib/utils/uuid'

type Props = { initialData: PharmacyPageData; isolatedDeckPreview?: boolean; rankingEnabled?:boolean; rankingViewerKey?:string }

const statusLabels: Record<string, string> = {
  DRAFT: '准备中',
  SCHEDULED: '待开始',
  ACTIVE: '进行中',
  PAUSED: '药房暂时停诊',
  ENDED: '已结束',
}

const availabilityLabels: Record<string, string> = {
  AVAILABLE: '可参与',
  LOGIN_REQUIRED: '登录后参与',
  DAILY_LIMIT_REACHED: '今日次数已用完',
  TOTAL_LIMIT_REACHED: '本期次数已用完',
  INSUFFICIENT_POINTS: '挂号费不足',
}

function formatFee(value: number) {
  return new Intl.NumberFormat('zh-CN').format(value)
}

function formatDate(value: string | null | undefined, withYear = false) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', ...(withYear ? { year: 'numeric' as const } : {}), month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

function makeIdempotencyKey(prefix: string) {
  // 统一安全 UUID 工具：无 crypto.randomUUID 时回退 getRandomValues 的 RFC 9562 v4；
  // 两者都不可用时抛 UUIDGenerationError，由调用方在扣费前安全终止。
  return `${prefix}-${createUUID()}`.slice(0, 191)
}

const phaseLabels: Record<GiftPhase, string> = {
  waiting: '等待药房确认…',
  revealing: '正在揭晓礼物…',
}

type PendingDrawRequest = { key: string; drawCount: PharmacyDrawCount }

function pendingDrawStorageKey(userId: string, campaignId: string) {
  return `angel-gift:pending-draw:${userId}:${campaignId}`
}

function parsePendingDrawRequest(value: string | null): PendingDrawRequest | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as { key?: unknown; drawCount?: unknown }
    if (typeof parsed.key !== 'string' || !parsed.key || parsed.key.length > 191 || !ALLOWED_PHARMACY_DRAW_COUNTS.includes(parsed.drawCount as PharmacyDrawCount)) return null
    return { key: parsed.key, drawCount: parsed.drawCount as PharmacyDrawCount }
  } catch {
    return null
  }
}

function readPendingDrawRequest(userId: string, campaignId: string) {
  if (typeof window === 'undefined') return null
  const key = pendingDrawStorageKey(userId, campaignId)
  try {
    const stored = parsePendingDrawRequest(window.sessionStorage.getItem(key))
    if (stored) return stored
  } catch { /* Fall back to local storage when session storage is unavailable. */ }
  try { return parsePendingDrawRequest(window.localStorage.getItem(key)) } catch { return null }
}

function persistPendingDrawRequest(userId: string, campaignId: string, request: PendingDrawRequest) {
  if (typeof window === 'undefined') return false
  const key = pendingDrawStorageKey(userId, campaignId)
  const value = JSON.stringify(request)
  try { window.localStorage.setItem(key, value); return true } catch { /* Fall back to same-tab storage. */ }
  try { window.sessionStorage.setItem(key, value); return true } catch { return false }
}

function clearPendingDrawRequest(userId: string, campaignId: string) {
  if (typeof window === 'undefined') return
  const key = pendingDrawStorageKey(userId, campaignId)
  try { window.sessionStorage.removeItem(key) } catch { /* Storage is optional. */ }
  try { window.localStorage.removeItem(key) } catch { /* Storage is optional. */ }
}

function DrawControl({ count, disabled, waiting, recovery, onClick }: { count: PharmacyDrawCount; disabled: boolean; waiting?: boolean; recovery: boolean; onClick: () => void }) {
  const label = waiting ? '配药中…' : recovery ? (count === 1 ? '恢复上次结果' : `恢复上次 ${count} 连抽`) : `执药 ${count} 次`
  return <button type="button" className={`angel-gift-draw-option ${cdStyles.drawControl}`} data-count={count} disabled={disabled} aria-label={label} onClick={onClick}>
    {waiting || recovery ? <span className={cdStyles.drawMessage}>{label}</span> : <><span className={cdStyles.drawKicker}>执药</span><span className={cdStyles.drawCount}><span className={cdStyles.drawDigits}>{count}</span><small>次</small></span></>}
  </button>
}

function errorMessage(payload: unknown, fallback: string) {
  if (payload && typeof payload === 'object' && 'message' in payload && typeof payload.message === 'string') return payload.message
  if (payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string') return payload.error
  return fallback
}

function ResultModal({ draws, cdDraws, duplicateTotal, duplicateRequired, theme, themeTitle, reduced, fromStage, attachAward, deck, deckExpanded, deckSurface, onClose, onContinue }: {
  draws: PharmacyDrawView[]; cdDraws: CdPrize[]; duplicateTotal: number; duplicateRequired: number | null
  theme: CdShelfTheme; themeTitle: string; reduced: boolean; fromStage: boolean
  attachAward?: (node: HTMLDivElement | null) => void; deck?: CdDeckInteraction; deckExpanded?: boolean; deckSurface?: ReactNode; onClose: () => void; onContinue: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  const [selected, setSelected] = useState(0)
  const [sealing, setSealing] = useState(false)
  const leaving = useRef(false)
  const handlers = useRef({ onClose, onContinue })
  handlers.current = { onClose, onContinue }

  function finish(continueBrowsing = false, collect = false) {
    if (leaving.current) return
    leaving.current = true
    if (!collect || reduced) {
      if (continueBrowsing) handlers.current.onContinue()
      else handlers.current.onClose()
      return
    }
    const expanded = !!dialogRef.current?.querySelector('[data-result-disc][data-expanded], [data-result-disc] [data-returning-disc]')
    setSealing(true)
    closeTimer.current = window.setTimeout(() => handlers.current.onClose(), expanded ? 1200 : 300)
  }
  const finishRef = useRef(finish)
  finishRef.current = finish
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        finishRef.current()
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        const first = focusable[0]
        const last = focusable.at(-1)
        if (first && last && ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last))) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus({ preventScroll: true })
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(closeTimer.current)
      document.removeEventListener('keydown', onKeyDown)
      // The initiating draw control is disabled until the receipt is cleared.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return
        if (previous?.isConnected && !previous.matches(':disabled')) previous.focus({ preventScroll: true })
        else document.querySelector<HTMLButtonElement>('.angel-gift-draw-option:not(:disabled)')?.focus({ preventScroll: true })
      })
    }
  }, [])

  const first = draws[0]
  const last = draws[draws.length - 1]
  const active = draws[selected]
  const prize = cdDraws[selected]
  const isBatch = draws.length > 1
  const hidden = isHiddenCdBadge(prize)
  const activeTier = hidden ? 'hidden' : prize.rarity ?? 'white'
  const newHidden = draws.some((draw, i) => draw.isNewBadge && isHiddenCdBadge(cdDraws[i]))
  const containsNew = draws.some(draw => draw.isNewBadge)
  const title = newHidden ? '隐藏唱片入柜' : isBatch ? `本次执药结果 · ${draws.length} 次` : first.isNewBadge ? '新药入柜' : first.isDuplicate ? '这味药，你已经有了。' : first.prizeType === 'POINTS' ? '药房找零' : '请接收你的药'
  const subtitle = newHidden ? '你发现了一张隐藏唱片' : !isBatch && containsNew ? '你的唱片收藏又多了一张' : ''
  const spend = draws.reduce((sum, draw) => sum + draw.drawCost, 0)
  const tierTint = hidden ? '#ebbe78' : theme.tiers[prize.rarity ?? 'white'].color

  return (
    <div className={`angel-gift-modal-backdrop ${cdStyles.collectionBackdrop}`} role="presentation" data-from-stage={fromStage || undefined} data-sealing={sealing || undefined} data-deck-expanded={deckExpanded || undefined}
      onMouseDown={(event) => { if (event.target === event.currentTarget) finish() }}>
      <div ref={dialogRef} className={`angel-gift-result-modal ${cdStyles.collectionReceipt}`} data-collection-receipt="" data-batch={isBatch || undefined}
        data-rarity={activeTier} role="dialog" aria-modal="true" aria-labelledby="angel-gift-result-title" style={{ '--receipt-tier': tierTint } as CSSProperties}>
        <button ref={closeRef} type="button" className={cdStyles.collectionClose} onClick={() => finish()} aria-label="关闭结果">×</button>
        <header className={cdStyles.collectionHeader}>
          <p>执药记录 <span aria-hidden="true">/</span> <time dateTime={first.drawAt}>{formatDate(first.drawAt)}</time></p>
          <h2 id="angel-gift-result-title">{title}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
        </header>
        <div className={isBatch ? cdStyles.collectionShowcase : `angel-gift-result-entry ${cdStyles.collectionShowcase}`}>
          <CdResultJewel key={active.id} prize={prize} index={selected} theme={theme} title={themeTitle} reduced={reduced}
            fromStage={!isBatch && fromStage} sealing={sealing} artHost={isBatch ? undefined : attachAward} deck={deck} />
        </div>
        <div className={cdStyles.collectionMeta} aria-live="polite">
          <strong>{active.prizeName}</strong>
          <span className={cdStyles.collectionTier}>{cdPrizeTierLabel(prize)}</span>
          {active.badge?.serial ? <span className={cdStyles.collectionSerial}>{active.badge.serial}</span> : null}
          {active.isNewBadge ? <p>已收入你的唱片收藏柜</p> : null}
          {active.isDuplicate ? <p>余药 +1 · 当前余药 {duplicateTotal}{duplicateRequired ? ` / ${duplicateRequired}，集齐后可前往药房回收。` : ' · 本期未开启余药回收。'}</p> : null}
          {active.prizeType === 'POINTS' ? <p>+{formatFee(active.rewardAmount || 0)} 挂号费</p> : null}
        </div>
        {isBatch ? <div className={cdStyles.collectionGrid} aria-label="本次执药唱片">
          {draws.map((draw, i) => {
            const disc = cdDraws[i]
            return <button className={`angel-gift-result-entry ${cdStyles.collectionEntry}`} type="button" key={draw.id} aria-label={draw.prizeName}
              aria-pressed={selected === i} disabled={sealing} data-rarity={isHiddenCdBadge(disc) ? 'hidden' : disc.rarity ?? 'white'}
              style={{ '--receipt-tier': isHiddenCdBadge(disc) ? '#ebbe78' : theme.tiers[disc.rarity ?? 'white'].color } as CSSProperties} onClick={() => setSelected(i)}>
              <CdResultCaseFace prize={disc} index={i} title={themeTitle} />
              <strong>{draw.prizeName}</strong><span>{cdPrizeTierLabel(disc)}</span>
            </button>
          })}
        </div> : null}
        <dl className={`angel-gift-result-balance ${cdStyles.collectionLedger}`}>
          <dt>本次执药</dt><dd>−{formatFee(spend)} 挂号费</dd>
          <dt>当前挂号费</dt><dd>{formatFee(last.balanceAfter)}</dd>
        </dl>
        <footer className={cdStyles.collectionActions}>
          <button type="button" disabled={sealing} onClick={() => finish(false, true)}>{isBatch ? '全部收下' : '收下唱片'}</button>
          <button type="button" disabled={sealing} onClick={() => finish(true)}>返回唱片柜</button>
        </footer>
        {deckSurface}
      </div>
    </div>
  )
}

function DrawConfirmationModal({ drawCount, campaignComplete, cost, onCancel, onConfirm }: { drawCount: PharmacyDrawCount; campaignComplete: boolean; cost: number; onCancel: () => void; onConfirm: (suppressToday: boolean) => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [suppressToday, setSuppressToday] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])')].filter((element) => !element.hasAttribute('disabled'))
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (first && last && ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last))) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [onCancel])

  const copy = campaignComplete
    ? drawCount === 1
      ? '你已集齐本期药柜全部奖励，继续参与仍会按当前规则正常抽取。'
      : `你已集齐本期药柜全部奖励，即将进行 ${drawCount} 连抽，是否仍要参与？`
    : `即将进行 ${drawCount} 连抽，是否继续？`
  function handleConfirm() {
    if (submitting) return
    setSubmitting(true)
    onConfirm(suppressToday)
  }
  return (
    <div className="angel-gift-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <div ref={dialogRef} className="angel-gift-result-modal angel-gift-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="angel-gift-draw-confirm-title" aria-describedby="angel-gift-draw-confirm-copy">
        <h2 id="angel-gift-draw-confirm-title">{campaignComplete ? '当期奖励已全部拥有' : '确认参与抽取'}</h2>
        <p id="angel-gift-draw-confirm-copy" className="angel-gift-confirm-copy">{copy}</p>
        <p className="angel-gift-confirm-cost">本次消耗 {formatFee(cost * drawCount)} 挂号费</p>
        <label className="angel-gift-confirm-checkbox"><input type="checkbox" checked={suppressToday} onChange={(event) => setSuppressToday(event.target.checked)} />今日不再提醒</label>
        <div className="angel-gift-modal-actions"><button ref={cancelRef} type="button" className="angel-gift-button secondary" onClick={onCancel} disabled={submitting}>取消</button><button type="button" className="angel-gift-button primary" onClick={handleConfirm} disabled={submitting} aria-busy={submitting}>{submitting ? '处理中…' : campaignComplete ? '仍要参与' : '继续抽取'}</button></div>
      </div>
    </div>
  )
}

function RecycleAllConfirmationModal({ recyclableCount, recyclableTypeCount, rewardAmount, campaignTitle, onCancel, onConfirm }: { recyclableCount: number; recyclableTypeCount: number; rewardAmount: number; campaignTitle?: string; onCancel: () => void; onConfirm: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button, [tabindex]:not([tabindex="-1"])')].filter((element) => !element.hasAttribute('disabled'))
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (first && last && ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last))) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [onCancel])

  return (
    <div className="angel-gift-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <div ref={dialogRef} className="angel-gift-result-modal angel-gift-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="angel-gift-recycle-confirm-title" aria-describedby="angel-gift-recycle-confirm-copy">
        <h2 id="angel-gift-recycle-confirm-title">确认一键回收</h2>
        <p id="angel-gift-recycle-confirm-copy" className="angel-gift-confirm-copy">{campaignTitle ? <>将回收「{campaignTitle}」全部 {recyclableCount} 枚余药，涉及 {recyclableTypeCount} 种勋章，共获得 {formatFee(rewardAmount)} 挂号费。</> : <>将回收本期全部 {recyclableCount} 枚余药，涉及 {recyclableTypeCount} 种勋章，共获得 {formatFee(rewardAmount)} 挂号费。</>}</p>
        <div className="angel-gift-modal-actions"><button ref={cancelRef} type="button" className="angel-gift-button secondary" onClick={onCancel}>暂不回收</button><button type="button" className="angel-gift-button primary" onClick={onConfirm}>确认全部回收</button></div>
      </div>
    </div>
  )
}

export function AngelGiftClient({ initialData, isolatedDeckPreview = false,rankingEnabled=false,rankingViewerKey }: Props) {
  const [data, setData] = useState(initialData)
  const [selectedCampaignId, setSelectedCampaignId] = useState(initialData.campaign?.id || '')
  const [campaignLoading, setCampaignLoading] = useState(false)
  const [drawPhases, setDrawPhases] = useState<Record<string, GiftPhase | undefined>>({})
  const [cdPreview, setCdPreview] = useState<CdInspectSelection | null>(null)
  const [cdSound, setCdSound] = useState(false)
  const [cdAudio] = useState(createCdAudio)
  useEffect(() => {
    try { setCdSound(localStorage.getItem(CD_SOUND_KEY) === '1') } catch { /* Sound stays off. */ }
    return cdAudio.close
  }, [cdAudio])
  const [pendingDrawCounts, setPendingDrawCounts] = useState<Record<string, PharmacyDrawCount>>({})
  const [resultsByCampaign, setResultsByCampaign] = useState<Record<string, PharmacyDrawView[]>>({})
  const [error, setError] = useState('')
  const [skipAnimation, setSkipAnimation] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  // This opt-in belongs only to the isolated browser fixture; no route, setting, or query enables it.
  const cdHost=useCdMusicHost()
  const deckEnabled = Boolean(cdHost || isolatedDeckPreview) && data.isAuthenticated && !!data.user
  const deckTarget = useRef<HTMLDivElement>(null)
  const [localDeckOpen,setLocalDeckOpen]=useState(false)
  const deckOpen=cdHost?.expanded??localDeckOpen;const setDeckOpen=cdHost?.setExpanded??setLocalDeckOpen
  const openBeforeDrag = useRef(false)
  const localTransport=useCdDeckTray<CdPrize>(deckEnabled&&!cdHost,reducedMotion)
  const transport=cdHost?.transport??localTransport
  const canLoad = (prize: CdPrize) => prize.type === 'BADGE' && Boolean(prize.image)
  function loadDisc(prize: CdPrize, trusted: boolean, from?: {x:number;y:number}) {
    if (!canLoad(prize)) return
    if(cdHost){
      const campaignId=data.campaign?.id
      if(campaignId)void cdHost.requestLoad(campaignId,prize,trusted,from).then(ok=>{if(ok===false)setError('这张唱片暂未收录可用歌曲')})
      return
    }
    const serial = transport.load(prize, from)
    if (serial !== undefined) cdAudio.acceptedLoad(serial, trusted && audible)
  }
  const gestures = useAngelGiftCdDrag<CdPrize>({
    target: deckTarget,
    enabled: deckEnabled,
    onArm: () => { openBeforeDrag.current = deckOpen; setDeckOpen(true) },
    onCancel: () => setDeckOpen(openBeforeDrag.current),
    onDrop: (prize, point, trusted) => loadDisc(prize, trusted, point),
  })
  const deck: CdDeckInteraction | undefined = deckEnabled ? {
    dragging: !!gestures.drag, canLoad, canQuickPlay:prize=>cdHost?canLoad(prize)&&prize.audioAvailable===true:canLoad(prize), begin:gestures.begin, preventDragClick:gestures.preventDragClick,
    load:(prize, trusted) => { if(canLoad(prize)){setDeckOpen(true);loadDisc(prize, trusted)} },
  } : undefined
  const deckOwner = useRef(data.user?.id)
  const cancelDeckDrag=gestures.cancel
  const resetDeck=transport.reset
  useEffect(() => {
    if (deckOwner.current === data.user?.id && deckEnabled) return
    const changed = deckOwner.current !== data.user?.id
    deckOwner.current = data.user?.id
    if (changed || transport.tray || deckOpen) {
      cdAudio.stopTransport()
      cancelDeckDrag()
      resetDeck()
      setDeckOpen(false)
    }
  }, [cancelDeckDrag, cdAudio, data.user?.id, deckEnabled, deckOpen, resetDeck, transport.tray,setDeckOpen])
  const loaded = transport.tray
  const deckSurface = deck ? <>
    <AngelGiftCdDeck expanded={deckOpen} onExpandedChange={open=>{gestures.cancel();setDeckOpen(open)}}
      dropTargetRef={deckTarget} dropState={gestures.drag ? gestures.drag.over ? 'over' : 'armed' : 'idle'} reduced={reducedMotion}
      tray={loaded ? { serial:loaded.serial, title:loaded.disc.title, phase:loaded.phase, from:loaded.from, face:<CdDeckDisc prize={loaded.disc} /> } : undefined}
      playback={cdHost?.playback} loadingAudio={cdHost?.loadingAudio}
      onPlaybackStarted={cdHost?.cue.stopTransport??cdAudio.stopTransport}
      onEject={cdHost?.eject??(()=>{cdAudio.stopTransport(loaded?.serial);transport.eject()})} />
    {gestures.drag ? <div ref={gestures.ghost} className={cdStyles.deckGhost} data-deck-ghost="" aria-hidden="true"><CdDeckDisc prize={gestures.drag.disc} /></div> : null}
  </> : null
  const [recycleBusyByCampaign, setRecycleBusyByCampaign] = useState<Record<string, boolean>>({})
  const [recycleAllConfirm, setRecycleAllConfirm] = useState<string | null>(null)
  const [recycleSuccess, setRecycleSuccess] = useState('')
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyPage, setHistoryPage] = useState(1)
  const [drawConfirmation, setDrawConfirmation] = useState<PharmacyDrawCount | null>(null)
  const [drawConfirmationSubmitting, setDrawConfirmationSubmitting] = useState(false)
  usePopupBlocker(Boolean(drawConfirmation || drawConfirmationSubmitting || recycleAllConfirm || Object.values(drawPhases).some(Boolean) || Object.values(recycleBusyByCampaign).some(Boolean) || Object.values(resultsByCampaign).some(rows=>rows.length>0)))
  const selectedCampaignIdRef = useRef(initialData.campaign?.id || '')
  const campaignDataCacheRef = useRef(new Map<string, PharmacyPageData>(initialData.campaign ? [[initialData.campaign.id, initialData]] : []))
  const selectionRequestRef = useRef(0)
  const historyRequestRef = useRef(0)
  const drawKeysByCampaignRef = useRef(new Map<string, PendingDrawRequest>())
  const drawInFlightByCampaignRef = useRef(new Set<string>())
  const acquiringDrawLockRef = useRef(false)
  const drawControllerRef = useRef<AbortController | null>(null)
  useEffect(() => () => drawControllerRef.current?.abort(), [])
  const recycleKeysByCampaignRef = useRef(new Map<string, string>())
  const recycleAllKeysByCampaignRef = useRef(new Map<string, string>())

  const campaign = data.campaign?.id === selectedCampaignId ? data.campaign : null
  const result = campaign && campaign.status !== 'SCHEDULED' ? resultsByCampaign[campaign.id] || null : null
  const cdDraw = useMemo(() => result?.map(draw=>{
    const disc=toCdDraw(draw)
    const match=data.campaign?.cdCabinet?.find(prize=>prize.badgeId===disc.badgeId)
    return {...disc,audioAvailable:match?.audioAvailable}
  }) || null, [result,data.campaign?.cdCabinet])

  // Move the host, not the React artwork: a playing GIF survives the flight into its receipt.
  const awardId = cdDraw?.length === 1 ? cdDraw[0].id : null
  const awardHost = useMemo(() => {
    if (!awardId || typeof document === 'undefined') return null
    const host = document.createElement('div')
    host.dataset.sharedAward = awardId
    return host
  }, [awardId])
  const previousAward = useRef<{ id: string; rect: DOMRect } | null>(null)
  const awardTransition = useRef<Animation | null>(null)
  useEffect(() => () => { awardTransition.current?.cancel(); awardHost?.remove() }, [awardHost])
  const attachStageAward = useCallback((node: HTMLDivElement | null) => {
    if (!node || !awardHost) return
    awardTransition.current?.cancel()
    node.append(awardHost)
  }, [awardHost])
  const reducedRef = useRef(reducedMotion)
  reducedRef.current = reducedMotion
  const attachReceiptAward = useCallback((node: HTMLDivElement | null) => {
    if (!node || !awardHost) return
    node.append(awardHost)
    const prior = previousAward.current
    if (!prior || prior.id !== awardId || reducedRef.current || typeof awardHost.animate !== 'function') return
    const first = prior.rect
    const last = awardHost.getBoundingClientRect()
    if (!last.width || !last.height) return
    awardTransition.current?.cancel()
    awardTransition.current = awardHost.animate([
      { transform: `translate(${first.left + first.width / 2 - last.left - last.width / 2}px,${first.top + first.height / 2 - last.top - last.height / 2}px) scale(${first.width / last.width})` },
      { transform: 'none' },
    ], { duration: 380, easing: 'cubic-bezier(.22,.7,.28,1)' })
  }, [awardHost, awardId])
  const cdTheme = campaign?.cdShelf?.theme ?? DEFAULT_CD_THEME
  const audible = cdSound && cdTheme.sound
  useEffect(() => {
    if (!audible) cdAudio.stopTransport()
    const hidden = () => { if (document.hidden) cdAudio.stopTransport() }
    document.addEventListener('visibilitychange', hidden)
    return () => document.removeEventListener('visibilitychange', hidden)
  }, [audible, cdAudio])
  const cdPrizes = useMemo(() => campaign?.cdShelf?.prizes ?? (campaign?.prizes || []).filter((prize) =>
    isVisibleCdPrize({ ...prize, type: prize.type || (prize.badge ? 'BADGE' : 'POINTS') }),
  ).map((prize) => ({
    id: prize.id, type: prize.type || (prize.badge ? 'BADGE' : 'POINTS'), title: prize.name,
    image: prize.badge?.imageUrl, badgeId: prize.badge?.id, probability: prize.probability, rewardAmount: prize.rewardAmount,
    owned: prize.badge && data.user ? campaign?.cabinet.some((entry) => entry.id === prize.badge?.id && Boolean(entry.obtainedAt)) : null,
  })), [campaign, data.user])
  const cdCabinet = useMemo(() => {
    if (campaign?.cdCabinet) return campaign.cdCabinet
    const byBadge = new Map(cdPrizes.filter((prize) => prize.badgeId).map((prize) => [prize.badgeId!, prize]))
    const discs: CdPrize[] = (campaign?.cabinet ?? []).filter((badge) => !badge.locked).map((badge) => ({
      ...byBadge.get(badge.id), id: 'cabinet-' + badge.id, badgeId: badge.id, title: badge.name,
      type: 'BADGE', image: badge.imageUrl, owned: data.user ? Boolean(badge.obtainedAt) : null,
    }))
    return [...discs, ...cdPrizes.filter((prize) => prize.type !== 'BADGE')]
  }, [campaign, cdPrizes, data.user])
  function changeCdSound(enabled: boolean) {
    setCdSound(enabled)
    try { localStorage.setItem(CD_SOUND_KEY, enabled ? '1' : '0') } catch { /* Nonessential setting. */ }
    if (enabled) cdAudio.prepare()
    else cdAudio.close()
  }
  const upcomingCampaign = data.upcomingCampaign
  const user = data.user
  const pendingCampaignId = campaign?.status === 'SCHEDULED' ? undefined : campaign?.id
  const pendingUserId = user?.id
  const required = data.duplicate.required
  const recycleBusy = Object.values(recycleBusyByCampaign).some(Boolean)
  const duplicateArchive = data.duplicateArchive ?? []
  const allDuplicateTotal = data.duplicate.total + duplicateArchive.reduce((total, round) => total + round.total, 0)
  // Hidden members only enter this viewer-specific list after their own reveal.
  // Count revealed hidden members, but not the separate collection reward.
  const revealedCabinet = (campaign?.collection.visibleBadges ?? []).filter(badge => !badge.isReward && (badge.isHidden || badge.visibility === 'PUBLIC'))
  const revealedOwnedCount = revealedCabinet.filter(badge => badge.isOwned).length
  const confirmedArchiveRound = duplicateArchive.find(round => round.campaignId === recycleAllConfirm)
  const confirmRecycleData = recycleAllConfirm === campaign?.id ? data.duplicate : confirmedArchiveRound
  const canRecycle = Boolean(user && campaign?.duplicateRecycleEnabled && required && data.duplicate.total >= required && !recycleBusy)
  const canRecycleAll = Boolean(user && campaign?.duplicateRecycleEnabled && data.duplicate.recyclableCount > 0 && !recycleBusy)
  const status = campaign?.status || null
  const campaignComplete = Boolean(campaign?.collection.collectionComplete)
  const isLimitReached = Boolean(user && campaign && ((campaign.dailyDrawLimit !== null && user.todayCount >= campaign.dailyDrawLimit) || (campaign.totalDrawLimit !== null && user.totalCount >= campaign.totalDrawLimit)))
  const insufficient = Boolean(user && campaign && user.balance < campaign.drawCost)
  const availableDraws = campaign && user && status !== 'SCHEDULED'
    ? calculateAvailablePharmacyDraws({ balance: user.balance, cost: campaign.drawCost, todayCount: user.todayCount, dailyLimit: campaign.dailyDrawLimit, totalCount: user.totalCount, totalLimit: campaign.totalDrawLimit })
    : 0
  const activeCampaignId = campaign?.id
  const phase = activeCampaignId && status !== 'SCHEDULED' ? drawPhases[activeCampaignId] : undefined
  const campaignIsDrawing = Boolean(phase)
  const revealResults = useCallback(() => {
    if (!activeCampaignId) return
    const rect = awardHost?.getBoundingClientRect()
    previousAward.current = awardId && rect && rect.width > 0 ? { id: awardId, rect } : null
    setDrawPhases((current) => current[activeCampaignId] === 'revealing' ? { ...current, [activeCampaignId]: undefined } : current)
  }, [activeCampaignId, awardHost, awardId])

  useEffect(() => {
    if (phase !== 'revealing') return
    if (!skipAnimation && !reducedMotion) return
    setDrawPhases((current) => activeCampaignId ? { ...current, [activeCampaignId]: undefined } : current)
  }, [activeCampaignId, phase, skipAnimation, reducedMotion])

  useEffect(() => {
    if (!pendingCampaignId || !pendingUserId) return
    const synchronize = (event: StorageEvent) => {
      if (event.key !== pendingDrawStorageKey(pendingUserId, pendingCampaignId) || drawInFlightByCampaignRef.current.has(pendingCampaignId)) return
      const stored = readPendingDrawRequest(pendingUserId, pendingCampaignId)
      if (stored) drawKeysByCampaignRef.current.set(pendingCampaignId, stored)
      else drawKeysByCampaignRef.current.delete(pendingCampaignId)
      setPendingDrawCounts((current) => {
        const next = { ...current }
        if (stored) next[pendingCampaignId] = stored.drawCount
        else delete next[pendingCampaignId]
        return next
      })
    }
    window.addEventListener('storage', synchronize)
    return () => window.removeEventListener('storage', synchronize)
  }, [pendingCampaignId, pendingUserId])
  const pendingDrawCount = campaign && status !== 'SCHEDULED' ? pendingDrawCounts[campaign.id] : undefined

  function cacheAndApplyCampaignPage(campaignId: string, page: PharmacyPageData, preserveHistory = false) {
    const cached = campaignDataCacheRef.current.get(campaignId)
    if (preserveHistory && cached?.user?.id === page.user?.id && cached) {
      page = { ...page, history: cached.history, historyHasMore: cached.historyHasMore }
    }
    const balance = page.user?.balance
    if (balance !== undefined) {
      for (const [cachedId, cachedPage] of campaignDataCacheRef.current) {
        if (cachedPage.user) campaignDataCacheRef.current.set(cachedId, { ...cachedPage, user: { ...cachedPage.user, balance } })
      }
    }
    campaignDataCacheRef.current.set(campaignId, page)
    if (selectedCampaignIdRef.current === campaignId) setData(page)
    else if (balance !== undefined) setData((current) => current.user ? { ...current, user: { ...current.user, balance } } : current)
  }

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => { setReducedMotion(query.matches); if (query.matches) setSkipAnimation(true) }
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])

  useEffect(() => {
    if (!pendingCampaignId || !pendingUserId) return
    const stored = readPendingDrawRequest(pendingUserId, pendingCampaignId)
    if (!stored || drawKeysByCampaignRef.current.has(pendingCampaignId)) return
    drawKeysByCampaignRef.current.set(pendingCampaignId, stored)
    setPendingDrawCounts((current) => ({ ...current, [pendingCampaignId]: stored.drawCount }))
  }, [pendingCampaignId, pendingUserId])

  async function reloadPage(campaignId: string, preserveHistory = false) {
    const query = `?campaignId=${encodeURIComponent(campaignId)}`
    const response = await fetch(`/api/angel-gift${query}`, { cache: 'no-store' })
    const payload = await response.json().catch(() => null) as { ok?: boolean; data?: PharmacyPageData; message?: string }
    if (!response.ok || !payload.ok || !payload.data) throw new Error(errorMessage(payload, '药房信息暂时无法刷新'))
    if (payload.data.campaign?.id !== campaignId || payload.data.user?.id !== data.user?.id) throw new Error('返回的主题或账号与当前选择不一致')
    cacheAndApplyCampaignPage(campaignId, payload.data, preserveHistory)
    return payload.data
  }

  async function selectCampaign(campaignId: string) {
    if (!campaignId || campaignId === selectedCampaignIdRef.current || campaignIsDrawing || drawInFlightByCampaignRef.current.size || recycleBusy) return
    selectedCampaignIdRef.current = campaignId
    setSelectedCampaignId(campaignId)
    setError('')
    setHistoryPage(1)
    setHistoryBusy(false)
    historyRequestRef.current += 1
    setDrawConfirmation(null)
    setDrawConfirmationSubmitting(false)
    setCdPreview(null)
    setRecycleAllConfirm(null)
    setRecycleSuccess('')
    const requestId = ++selectionRequestRef.current
    setCampaignLoading(true)
    let selectedRoundExpired = false
    try {
      const response = await fetch(`/api/angel-gift?campaignId=${encodeURIComponent(campaignId)}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null) as { ok?: boolean; code?: string; data?: PharmacyPageData; message?: string }
      const selectedOption = payload?.data?.campaignOptions.find((option) => option.id === campaignId)
      const selectedCampaign = payload?.data?.campaign
      const isAnnouncedPreview = selectedCampaign?.status === 'SCHEDULED' && selectedCampaign.id === campaignId && payload?.data?.upcomingCampaign?.id === campaignId
      if ((response.status === 404 && payload?.code === 'CAMPAIGN_NOT_FOUND') || (response.ok && payload?.ok && payload.data && (!isAnnouncedPreview && (!selectedOption || selectedOption.status !== 'ACTIVE' || selectedCampaign?.id !== campaignId || selectedCampaign.status !== 'ACTIVE' || !selectedCampaign.prizePoolValid)))) {
        selectedRoundExpired = true
        const latestResponse = await fetch('/api/angel-gift', { cache: 'no-store' })
        const latestPayload = await latestResponse.json().catch(() => null) as { ok?: boolean; data?: PharmacyPageData }
        if (!latestResponse.ok || !latestPayload?.ok || !latestPayload.data) {
          if (requestId === selectionRequestRef.current) {
            selectedCampaignIdRef.current = ''
            setSelectedCampaignId('')
            setData((current) => ({ ...current, campaign: null, campaignOptions: [] }))
            setError('该主题已结束或暂不可参与，可选主题刷新失败，请刷新页面后重试。')
          }
          return
        }
        if (requestId === selectionRequestRef.current) {
          const fallbackId = latestPayload.data.campaign?.id || ''
          selectedCampaignIdRef.current = fallbackId
          setSelectedCampaignId(fallbackId)
          setData(latestPayload.data)
          setError('该主题已结束或暂不可参与，可选主题已更新。')
        }
        return
      }
      if (!response.ok || !payload?.ok || !payload.data || (!selectedOption && !isAnnouncedPreview) || selectedCampaign?.id !== campaignId) throw new Error(errorMessage(payload, '所选主题暂时无法加载'))
      campaignDataCacheRef.current.set(campaignId, payload.data)
      if (requestId === selectionRequestRef.current && selectedCampaignIdRef.current === campaignId) setData(payload.data)
    } catch (caught) {
      if (requestId === selectionRequestRef.current) {
        if (selectedRoundExpired) {
          selectedCampaignIdRef.current = ''
          setSelectedCampaignId('')
          setData((current) => ({ ...current, campaign: null, campaignOptions: [] }))
        } else {
          const previousCampaignId = data.campaign?.id || ''
          selectedCampaignIdRef.current = previousCampaignId
          setSelectedCampaignId(previousCampaignId)
        }
        setError(caught instanceof Error ? caught.message : '所选主题暂时无法加载')
      }
    } finally {
      if (requestId === selectionRequestRef.current) setCampaignLoading(false)
    }
  }

  async function draw(requestedCount: PharmacyDrawCount = 1) {
    if (!campaign || status === 'SCHEDULED' || !user || acquiringDrawLockRef.current) return
    acquiringDrawLockRef.current = true
    try {
      if (navigator.locks) {
        await navigator.locks.request(pendingDrawStorageKey(user.id, campaign.id), { ifAvailable: true }, async (lock) => {
          if (!lock) {
            setError('另一个窗口正在确认本次结果，请稍后查看执药记录。')
            return
          }
          await sendDraw(requestedCount)
        })
      } else {
        await sendDraw(requestedCount)
      }
    } catch {
      setError('浏览器暂时无法安全确认请求，请稍后重试。')
    } finally {
      acquiringDrawLockRef.current = false
    }
  }

  async function sendDraw(requestedCount: PharmacyDrawCount) {
    if (!campaign || status === 'SCHEDULED' || !user || campaignLoading || drawPhases[campaign.id] || drawInFlightByCampaignRef.current.has(campaign.id) || !ALLOWED_PHARMACY_DRAW_COUNTS.includes(requestedCount)) return
    const campaignId = campaign.id
    const pending = readPendingDrawRequest(user.id, campaignId) || drawKeysByCampaignRef.current.get(campaignId)
    if (pending && pending.drawCount !== requestedCount) {
      setError(`上次 ${pending.drawCount} 次抽奖的结果尚未确认，请先使用相同次数恢复结果。`)
      return
    }
    if (!pending && (availableDraws < requestedCount || status !== 'ACTIVE' || !campaign.prizePoolValid || isLimitReached)) return
    setError('')
    let request: PendingDrawRequest
    try {
      request = pending || { key: makeIdempotencyKey('draw'), drawCount: requestedCount }
    } catch {
      setError('暂时无法完成操作，请稍后重试。')
      return
    }
    if (!pending && !persistPendingDrawRequest(user.id, campaignId, request)) {
      setError('浏览器无法安全保存本次请求编号，请检查存储权限后重试。为避免结果未知时重复扣费，本次未发送抽奖请求。')
      return
    }
    drawKeysByCampaignRef.current.set(campaignId, request)
    setPendingDrawCounts((current) => ({ ...current, [campaignId]: request.drawCount }))
    setDrawPhases((current) => ({ ...current, [campaignId]: 'waiting' }))
    drawInFlightByCampaignRef.current.add(campaignId)
    let uncertainOutcome = true
    let reveal = false
    const controller = new AbortController()
    drawControllerRef.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 24000)
    try {
      const init: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId, idempotencyKey: request.key, drawCount: requestedCount }),
        signal: controller.signal,
      }

      // A reconnect queries the *original* committed result before even considering a retry.
      // A missing receipt can still be in flight; only the same business key can be retried.
      let response: Response
      if (pending) {
        response = await fetch('/api/angel-gift/draw-result', init)
        if (response.status === 404) {
          const reason = await response.clone().json().catch(() => null)
          if (reason?.code === 'DRAW_RESULT_PENDING') response = await fetch('/api/angel-gift', init)
        }
      } else {
        response = await fetch('/api/angel-gift', init)
      }
      const payload = await response.json().catch(() => null) as { ok?: boolean; code?: string; data?: { draw: PharmacyDrawView; draws?: PharmacyDrawView[]; page?: PharmacyPageData | null; duplicateTotal?: number; duplicateRequired?: number | null }; message?: string }
      const nextDraws = payload?.data?.draws?.length ? payload.data.draws : payload?.data?.draw ? [payload.data.draw] : []
      if (!response.ok || !payload?.ok || !payload.data || nextDraws.length !== requestedCount || nextDraws.some((entry) => entry.campaignId !== campaignId)) {
        if (response.status === 409 && payload?.ok === false && payload.code === 'DRAW_RESULT_VOIDED') {
          // The server authenticated the complete original receipt as voided.
          // Never automatically issue a new draw, nor clear an unrelated tab's newer key.
          uncertainOutcome = false
          const stored = readPendingDrawRequest(user.id, campaignId)
          const inMemory = drawKeysByCampaignRef.current.get(campaignId)
          if ((!stored || stored.key === request.key) && (!inMemory || inMemory.key === request.key)) {
            drawKeysByCampaignRef.current.delete(campaignId)
            setPendingDrawCounts((current) => { const next = { ...current }; delete next[campaignId]; return next })
            clearPendingDrawRequest(user.id, campaignId)
            try { await reloadPage(campaignId) } catch (refreshError) { console.error('[angel-gift.voided.refresh]', refreshError) }
          }
          throw new Error(errorMessage(payload, '上次执药已撤销，请重新选择次数。'))
        }
        if (!response.ok && response.status < 500 && payload?.ok === false && payload.code !== 'IDEMPOTENCY_KEY_INVALID' && payload.code !== 'DRAW_RESULT_PENDING' && response.status !== 401 && response.status !== 403 && response.status !== 429) {
          uncertainOutcome = false
          drawKeysByCampaignRef.current.delete(campaignId)
          setPendingDrawCounts((current) => { const next = { ...current }; delete next[campaignId]; return next })
          clearPendingDrawRequest(user.id, campaignId)
        }
        throw new Error(errorMessage(payload, '药房暂时无法完成执药，请稍后重试'))
      }
      const nextPage = payload.data.page
      if (nextPage?.campaign?.id === campaignId) cacheAndApplyCampaignPage(campaignId, nextPage)
      else {
        let refreshed = false
        try { await reloadPage(campaignId); refreshed = true } catch (refreshError) { console.error('[angel-gift.draw.refresh]', refreshError) }
        if (!refreshed && selectedCampaignIdRef.current === campaignId) setData((current) => ({ ...current, user: current.user ? { ...current.user, balance: payload.data!.draw.balanceAfter } : current.user, duplicate: { ...current.duplicate, total: payload.data!.duplicateTotal ?? current.duplicate.total, required: payload.data!.duplicateRequired !== undefined ? payload.data!.duplicateRequired : current.duplicate.required } }))
      }
      uncertainOutcome = false
      // A committed server receipt remains valid if only the refresh or reveal is interrupted.
      // Keep the previous balance in cache until we receive authoritative updated data.
      if (selectedCampaignIdRef.current === campaignId) {
        historyRequestRef.current += 1
        setHistoryBusy(false)
        setHistoryPage(1)
      }
      // Keep the request key until the user sees the confirmed result; a refresh
      // during the reveal can replay the same server transaction, not draw again.
      setResultsByCampaign((current) => ({ ...current, [campaignId]: nextDraws }))
      reveal = !skipAnimation && !reducedMotion && !document.hidden
      if (reveal) setDrawPhases((current) => ({ ...current, [campaignId]: 'revealing' }))
    } catch (caught) {
      const message = controller.signal.aborted ? '网络响应超时或连接已中断。' : caught instanceof Error ? caught.message : '药房暂时无法完成执药，请稍后重试'
      if (selectedCampaignIdRef.current === campaignId) {
        setError(uncertainOutcome ? `${message} 抽奖结果尚未确认；再次选择相同抽取次数会复用原请求编号并恢复原结果，不会重复扣费。` : message)
      }
    } finally {
      window.clearTimeout(timeout)
      if (drawControllerRef.current === controller) drawControllerRef.current = null
      drawInFlightByCampaignRef.current.delete(campaignId)
      if (!reveal) setDrawPhases((current) => ({ ...current, [campaignId]: undefined }))
    }
  }

  function isDrawConfirmationSuppressedToday(campaignId: string) {
    if (typeof window === 'undefined'||!user?.id) return false
    try {
      const dateKey = getAngelGiftShanghaiDateKey()
      return window.localStorage.getItem(getAngelGiftDrawConfirmationStorageKey(user.id,campaignId,dateKey)) === '1'
    } catch {
      return false
    }
  }

  function suppressDrawConfirmationToday(campaignId: string) {
    if (typeof window === 'undefined'||!user?.id) return
    try {
      const dateKey = getAngelGiftShanghaiDateKey()
      window.localStorage.setItem(getAngelGiftDrawConfirmationStorageKey(user.id,campaignId,dateKey), '1')
    } catch {
      // Private browsing and blocked storage should not prevent drawing.
    }
  }

  function requestDraw(requestedCount: PharmacyDrawCount = 1) {
    if (audible && !reducedMotion) cdAudio.prepare()
    const storedPending = campaign && user ? readPendingDrawRequest(user.id, campaign.id) : null
    const pending = campaign ? pendingDrawCounts[campaign.id] || storedPending?.drawCount : undefined
    if (!campaign || status === 'SCHEDULED' || !user || campaignLoading || result || drawPhases[campaign.id] || drawInFlightByCampaignRef.current.has(campaign.id) || drawConfirmationSubmitting || !ALLOWED_PHARMACY_DRAW_COUNTS.includes(requestedCount)) return
    if (pending && pending !== requestedCount) {
      setError(`上次 ${pending} 次抽奖的结果尚未确认，请先使用相同次数恢复结果。`)
      return
    }
    if (pending === requestedCount) {
      void draw(requestedCount)
      return
    }
    if (!pending && availableDraws < requestedCount) return
    const shouldConfirm = shouldConfirmAngelGiftDraw({ drawCount: requestedCount, campaignComplete, suppressToday: isDrawConfirmationSuppressedToday(campaign.id) })
    if (!shouldConfirm) {
      void draw(requestedCount)
      return
    }
    setDrawConfirmation(requestedCount)
  }

  function cancelDrawConfirmation() {
    setDrawConfirmation(null)
    setDrawConfirmationSubmitting(false)
  }

  function confirmDraw(suppressToday: boolean) {
    if (!campaign || !drawConfirmation || drawConfirmationSubmitting) return
    const requestedCount = drawConfirmation
    setDrawConfirmationSubmitting(true)
    if (suppressToday) suppressDrawConfirmationToday(campaign.id)
    setDrawConfirmation(null)
    void draw(requestedCount).finally(() => setDrawConfirmationSubmitting(false))
  }

  async function recycle() {
    if (!campaign || !canRecycle) return
    const campaignId = campaign.id
    setRecycleBusyByCampaign((current) => ({ ...current, [campaignId]: true }))
    setError('')
    let idempotencyKey: string
    try {
      idempotencyKey = recycleKeysByCampaignRef.current.get(campaignId) || makeIdempotencyKey('recycle')
      recycleKeysByCampaignRef.current.set(campaignId, idempotencyKey)
      const response = await fetch('/api/angel-gift/recycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId, idempotencyKey }) })
      const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { page?: PharmacyPageData | null; balance?: number; duplicateTotal?: number; duplicateRequired?: number }; message?: string }
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload, '余药回收暂时无法完成'))
      recycleKeysByCampaignRef.current.delete(campaignId)
      if (payload.data?.page?.campaign?.id === campaignId) cacheAndApplyCampaignPage(campaignId, payload.data.page)
      else {
        try { await reloadPage(campaignId) } catch (refreshError) { console.error('[angel-gift.recycle.refresh]', refreshError) }
      }
      if (selectedCampaignIdRef.current === campaignId) setHistoryPage(1)
    } catch (caught) {
      if (selectedCampaignIdRef.current === campaignId) setError(caught instanceof Error ? caught.message : '余药回收暂时无法完成')
    } finally {
      setRecycleBusyByCampaign((current) => { const next = { ...current }; delete next[campaignId]; return next })
    }
  }

  async function recycleAll(campaignId: string) {
    if (!campaign || !user || recycleBusy || campaignIsDrawing || drawInFlightByCampaignRef.current.size) return
    const selectedId = campaign.id
    const historical = duplicateArchive.find(round => round.campaignId === campaignId)
    if (campaignId === selectedId ? !canRecycleAll : !historical?.recycleEnabled || !historical.recyclableCount) return
    setRecycleBusyByCampaign((current) => ({ ...current, [campaignId]: true }))
    setError('')
    setRecycleSuccess('')
    let idempotencyKey: string
    try {
      idempotencyKey = recycleAllKeysByCampaignRef.current.get(campaignId) || makeIdempotencyKey('recycle-all')
      recycleAllKeysByCampaignRef.current.set(campaignId, idempotencyKey)
      const response = await fetch('/api/angel-gift/recycle/all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId, idempotencyKey }) })
      const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { page?: PharmacyPageData | null; recycledCount?: number; rewardAmount?: number }; message?: string }
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload, '余药回收暂时无法完成'))
      recycleAllKeysByCampaignRef.current.delete(campaignId)
      if (payload.data?.page?.user?.id && payload.data.page.user.id !== user.id) throw new Error('账号已切换，请刷新页面')
      if (payload.data?.page?.campaign?.id === campaignId) cacheAndApplyCampaignPage(campaignId, payload.data.page)
      // A historical round may no longer be selectable. Refresh the viewed
      // round, not the historical page, so balances and all inventory update.
      if (campaignId !== selectedId || payload.data?.page?.campaign?.id !== campaignId) {
        try { await reloadPage(selectedCampaignIdRef.current || selectedId, campaignId !== selectedId) } catch (refreshError) { console.error('[angel-gift.recycle-all.refresh]', refreshError) }
      }
      if (selectedCampaignIdRef.current === selectedId) {
        if (campaignId === selectedId) setHistoryPage(1)
        setRecycleSuccess(payload.data?.recycledCount
          ? `已回收 ${payload.data.recycledCount} 枚余药，共获得 ${formatFee(payload.data.rewardAmount || 0)} 挂号费`
          : '暂无可回收余药')
      }
    } catch (caught) {
      if (selectedCampaignIdRef.current === selectedId) setError(caught instanceof Error ? caught.message : '余药回收暂时无法完成')
    } finally {
      setRecycleBusyByCampaign((current) => { const next = { ...current }; delete next[campaignId]; return next })
    }
  }

  async function loadMoreHistory() {
    if (!campaign || historyBusy || !data.historyHasMore) return
    const campaignId = campaign.id
    const requestId = ++historyRequestRef.current
    setHistoryBusy(true)
    try {
      const nextPage = historyPage + 1
      const response = await fetch(`/api/angel-gift/history?campaignId=${encodeURIComponent(campaignId)}&page=${nextPage}&pageSize=10`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { items: PharmacyHistoryItem[]; hasMore: boolean }; message?: string }
      if (!response.ok || !payload.ok || !payload.data) throw new Error(errorMessage(payload, '执药记录暂时无法加载'))
      if (requestId === historyRequestRef.current && selectedCampaignIdRef.current === campaignId) {
        setData((current) => {
          if (current.campaign?.id !== campaignId) return current
          const next = { ...current, history: [...current.history, ...payload.data!.items], historyHasMore: payload.data!.hasMore }
          campaignDataCacheRef.current.set(campaignId, next)
          return next
        })
        setHistoryPage(nextPage)
      }
    } catch (caught) {
      if (requestId === historyRequestRef.current) setError(caught instanceof Error ? caught.message : '执药记录暂时无法加载')
    } finally {
      if (requestId === historyRequestRef.current) setHistoryBusy(false)
    }
  }

  function statusHint() {
    if (!campaign) return '当前没有正在展示的主题，请稍后再来。'
    if (status === 'SCHEDULED') return `主题将于 ${formatDate(campaign.startsAt)} 开始。`
    if (status === 'PAUSED') return '药房暂时停诊，已有药柜、余药和记录仍可查看。'
    if (status === 'ENDED') return '本期已经结束，已有勋章、余药和执药记录仍会保留。'
    if (status === 'ACTIVE' && !campaign.prizePoolValid) return '奖池配置异常，请联系管理员。'
    if (isLimitReached) return campaign.dailyDrawLimit !== null && user && user.todayCount >= campaign.dailyDrawLimit ? '今日已执完。' : '本期已执完。'
    if (insufficient && campaign) return `挂号费不够，今天的药先欠着。还需要 ${formatFee(campaign.drawCost - (user?.balance || 0))}。`
    return ''
  }

  function canRequestDraw(drawCount: PharmacyDrawCount) {
    if (!campaign || status === 'SCHEDULED' || !user || campaignLoading || campaignIsDrawing || recycleBusy || drawInFlightByCampaignRef.current.has(campaign.id)) return false
    if (pendingDrawCount !== undefined) return pendingDrawCount === drawCount
    return status === 'ACTIVE' && campaign.prizePoolValid && !isLimitReached && availableDraws >= drawCount
  }

  function dismissResult(continueDrawing = false) {
    if (!campaign || !user) return
    gestures.cancel()
    const campaignId = campaign.id
    drawKeysByCampaignRef.current.delete(campaignId)
    clearPendingDrawRequest(user.id, campaignId)
    setPendingDrawCounts((current) => { const next = { ...current }; delete next[campaignId]; return next })
    setResultsByCampaign((current) => { const next = { ...current }; delete next[campaignId]; return next })
    // A new draw always requires a fresh, visible button action with current cost.
    if (continueDrawing) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.angel-gift-draw-option:not(:disabled)')?.focus())
  }

  // The server, not the countdown, decides when preview becomes an active draw.
  const previewCampaignId = status === 'SCHEDULED' ? campaign?.id : undefined
  const previewStartsAt = status === 'SCHEDULED' ? campaign?.startsAt : undefined
  useEffect(() => {
    if (!previewCampaignId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    const requestId = selectionRequestRef.current
    const schedule = () => {
      if (controller.signal.aborted) return
      const remaining = previewStartsAt ? Date.parse(previewStartsAt) - Date.now() : 60_000
      timer = setTimeout(() => void check(), Number.isFinite(remaining) && remaining <= 0 ? 15_000 : Math.min(60_000, Math.max(1000, Number.isFinite(remaining) ? remaining : 60_000)))
    }
    async function check() {
      if (controller.signal.aborted || running) return
      if (document.hidden) { schedule(); return }
      running = true
      try {
        const response = await fetch('/api/angel-gift?campaignId=' + encodeURIComponent(previewCampaignId!), { cache: 'no-store', signal: controller.signal })
        const payload = await response.json().catch(() => null) as { ok?: boolean; data?: PharmacyPageData }
        if (controller.signal.aborted || selectedCampaignIdRef.current !== previewCampaignId || requestId !== selectionRequestRef.current) return
        if (response.ok && payload?.ok && payload.data?.campaign?.id === previewCampaignId) {
          const next = payload.data
          if (next.campaign?.status === 'ACTIVE' && next.campaign.prizePoolValid) {
            campaignDataCacheRef.current.set(previewCampaignId!, next)
            setData(next)
            return
          }
          if (next.campaign?.status === 'SCHEDULED' && next.upcomingCampaign?.id === previewCampaignId) {
            campaignDataCacheRef.current.set(previewCampaignId!, next)
            setCdPreview(current => current && !next.campaign?.cdShelf?.prizes.some(prize=>prize.id===current.prize.id) ? null : current)
            setData(next)
          }
        } else if(response.status===404){
          // An administrator may withdraw this announcement while it is open.
          // Clear the stale preview immediately rather than displaying old art.
          setCdPreview(null)
          const latest=await fetch('/api/angel-gift',{cache:'no-store',signal:controller.signal})
          const refreshed=await latest.json().catch(()=>null) as {ok?:boolean;data?:PharmacyPageData}
          if(controller.signal.aborted||selectedCampaignIdRef.current!==previewCampaignId||requestId!==selectionRequestRef.current)return
          if(latest.ok&&refreshed?.ok&&refreshed.data){
            const fallbackId=refreshed.data.campaign?.id||''
            selectedCampaignIdRef.current=fallbackId
            setSelectedCampaignId(fallbackId)
            setData(refreshed.data)
            return
          }
          selectedCampaignIdRef.current=''
          setSelectedCampaignId('')
          setData(current=>({...current,campaign:null,upcomingCampaign:null}))
          return
        }
      } catch { /* Network or clock failure must never unlock drawing. */ }
      finally { running = false }
      schedule()
    }
    const wake = () => { if (!document.hidden) { clearTimeout(timer); void check() } }
    document.addEventListener('visibilitychange', wake)
    schedule()
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', wake) }
  }, [previewCampaignId, previewStartsAt])

  const upcomingPreview = upcomingCampaign ? <button type="button" className="angel-gift-upcoming-card"
    style={{width:'100%', textAlign:'left', cursor:'pointer'}} disabled={campaignIsDrawing} aria-pressed={selectedCampaignId===upcomingCampaign.id}
    onClick={() => void selectCampaign(upcomingCampaign.id)}>
    <strong className="angel-gift-campaign-title">{upcomingCampaign.title}</strong>
    <time dateTime={upcomingCampaign.startsAt ?? undefined}>{formatDate(upcomingCampaign.startsAt, true)} 开启</time>
  </button> : null

  return (
    <section className={`angel-gift-page ${styles.editorial}`} aria-labelledby="angel-gift-title">
      <h1 id="angel-gift-title" className={styles.visuallyHidden}>天使的礼物</h1>

      {!data.isAuthenticated && status !== 'SCHEDULED' ? <div className="angel-gift-login-note"><span>登录后才能执药、收藏勋章并保留余药。</span><Link href="/login?redirect=%2Fangel-gift">登录后进入药房 →</Link></div> : null}
      <section className="angel-gift-campaign-selector" aria-labelledby="angel-gift-campaign-selector-title" aria-busy={campaignLoading}>
        <h2 id="angel-gift-campaign-selector-title" className={styles.visuallyHidden}>正在进行的主题</h2>
        {campaignLoading ? <div className="angel-gift-campaign-selector-heading"><span className="angel-gift-campaign-loading" role="status" aria-live="polite">正在读取所选主题…</span></div> : null}
        {data.campaignOptions.length ? <div className={`angel-gift-campaign-grid ${data.campaignOptions.length > 1 ? styles.multiRound : ''}`}>
          {data.campaignOptions.map((option) => {
            const selected = selectedCampaignId === option.id
            return <button
              key={option.id}
              type="button"
              className={`angel-gift-campaign-card${selected ? ' is-selected' : ''}${campaignLoading ? ' is-loading' : ''}`}
              onClick={() => void selectCampaign(option.id)}
              aria-pressed={selected}
              disabled={campaignIsDrawing}
              aria-label={`${option.title}，${statusLabels[option.status] || option.status}，${availabilityLabels[option.availability] || '参与状态未知'}${selected ? '，当前主题' : '，切换主题'}`}
            >
              <span className="angel-gift-campaign-card-content">
                <span className="angel-gift-campaign-card-topline"><span className="angel-gift-campaign-status"><span aria-hidden="true" />{statusLabels[option.status] || option.status}</span><span className="angel-gift-campaign-card-meta">{selected ? null : <span className="angel-gift-campaign-enter">切换主题</span>}{option.endsAt ? <time className={styles.campaignDate} dateTime={option.endsAt}>至 {formatDate(option.endsAt, true)}</time> : null}</span></span>
                <span className="angel-gift-campaign-card-main">
                  <span className="angel-gift-campaign-card-copy">
                    <strong className="angel-gift-campaign-title">{option.title}</strong>
                    {option.description ? <span className="angel-gift-campaign-description">{option.description}</span> : null}
                  </span>
                  {option.visualUrl ? <Image src={option.visualUrl} alt="" aria-hidden="true" width={68} height={68} className="angel-gift-campaign-card-image" unoptimized /> : null}
                </span>
              </span>
            </button>
          })}
        </div> : <p className="angel-gift-campaign-empty" role="status">当前暂无进行中的抽奖主题。</p>}
      </section>
      {error ? <div className="angel-gift-alert" role="alert">{error}</div> : null}

      {campaign && status === 'SCHEDULED' ? <>
        {upcomingPreview}
        {rankingEnabled?<AngelGiftRankingEntries campaignId={campaign.id} currentDraws={user?.totalCount} viewerKey={rankingViewerKey}/>:null}
        <section className={'angel-gift-pharmacy-box ' + cdStyles.cdPharmacy} aria-label="本期唱片池">
          <AngelGiftCdStage key={campaign.id} title={campaign.title} theme={cdTheme} prizes={cdPrizes}
            paused={Boolean(cdPreview)} reduced={reducedMotion} audio={cdAudio} sound={audible} onComplete={()=>{}} deck={deck}
            onDetails={setCdPreview} borrowedId={cdPreview && !cdPreview.cabinet ? cdPreview.prize.id : undefined} />
        </section>
      </> : campaign ? <>
        {upcomingPreview}

        <div className={styles.layout}><div className={styles.main}>
        <section className={`angel-gift-pharmacy-box ${cdStyles.cdPharmacy}`} aria-label="E院药房">
          <AngelGiftCdStage key={campaign.id} title={campaign.title} theme={cdTheme} prizes={cdPrizes} draw={phase === 'revealing' ? cdDraw : null}
            waiting={phase === 'waiting'} paused={Boolean(cdPreview || result && !phase || drawConfirmation || recycleAllConfirm)} reduced={reducedMotion} audio={cdAudio} sound={audible} onComplete={revealResults} deck={deck} attachAward={awardHost && awardId ? attachStageAward : undefined} onDetails={setCdPreview} borrowedId={cdPreview && !cdPreview.cabinet ? cdPreview.prize.id : undefined} />
          <div className="angel-gift-box-phase" aria-live="polite">{phase ? phaseLabels[phase] : ''}</div>
          <div className="angel-gift-draw-actions" aria-label="执药次数">
            <DrawControl count={1} disabled={!canRequestDraw(1)} waiting={campaignIsDrawing} recovery={pendingDrawCount === 1} onClick={() => requestDraw(1)} />
            {availableDraws >= 5 || pendingDrawCount === 5 ? <DrawControl count={5} disabled={!canRequestDraw(5)} recovery={pendingDrawCount === 5} onClick={() => requestDraw(5)} /> : null}
            {availableDraws >= 10 || pendingDrawCount === 10 ? <DrawControl count={10} disabled={!canRequestDraw(10)} recovery={pendingDrawCount === 10} onClick={() => requestDraw(10)} /> : null}
          </div>
          <div className={styles.fees}>
            {phase === 'revealing' ? <button type="button" className={styles.skip} onClick={() => setDrawPhases((current) => ({ ...current, [campaign.id]: undefined }))} aria-label="直接查看结果">跳过揭晓</button> : <label className={styles.skip}><input type="checkbox" checked={skipAnimation || reducedMotion} disabled={reducedMotion} onChange={(event) => setSkipAnimation(event.target.checked)} />跳过动画</label>}
            {cdTheme.sound ? <label className={styles.skip}><input type="checkbox" checked={cdSound} onChange={(event) => changeCdSound(event.target.checked)} />音效</label> : null}
            <span>每次消耗 <strong>{formatFee(campaign.drawCost)}</strong> 挂号费</span>
            <span>当前挂号费 <strong>{user ? formatFee(user.balance) : '—'}</strong></span>
          </div>
        </section>

        {statusHint() ? <p className="angel-gift-controls">{statusHint()}</p> : null}
        <PublishedProbabilityPanel key={campaign.id} campaign={campaign} />
        {rankingEnabled?<AngelGiftRankingEntries campaignId={campaign.id} currentDraws={user?.totalCount} viewerKey={rankingViewerKey}/>:null}
        <div className="angel-gift-limits">{campaign.dailyDrawLimit !== null ? <span>今日 {user?.todayCount || 0} / {campaign.dailyDrawLimit}</span> : null}{user ? <span>本期累计抽取 {user.totalCount} 次</span> : null}{campaign.totalDrawLimit !== null ? <span>本期上限 {user?.totalCount || 0} / {campaign.totalDrawLimit}</span> : null}</div>

        </div><div className={styles.aside}>
        <section className="angel-gift-panel" aria-labelledby="angel-gift-cabinet-title">
          <div className="angel-gift-panel-heading"><div><h2 id="angel-gift-cabinet-title">本期药柜</h2></div><strong aria-label="勋章收集进度">{revealedOwnedCount} <em>/ {revealedCabinet.length}</em></strong></div>
          <AngelGiftCdCabinet key={campaign.id} theme={cdTheme} title={campaign.title} prizes={cdCabinet} onDetails={setCdPreview} deck={deck} loadedBadgeId={loaded?.disc.badgeId} borrowedId={cdPreview?.cabinet ? cdPreview.prize.id : undefined} />
        </section>

        </div></div><div className={styles.details}>
        <section className="angel-gift-panel angel-gift-duplicate-panel" aria-labelledby="angel-gift-duplicate-title"><div className="angel-gift-panel-heading"><div><h2 id="angel-gift-duplicate-title">余药</h2></div><strong aria-label="全部未回收余药">{allDuplicateTotal} <em>枚</em></strong></div><p><strong>本期 {data.duplicate.total}{required ? ' / ' + required : ' 枚'}</strong> · {campaign.duplicateRecycleEnabled && required ? data.duplicate.total < required ? `还差 ${required - data.duplicate.total} 份` : `已集齐 ${required} 份，可以回收。` : '本期未开启余药回收。'}</p>{data.duplicate.byBadge.length ? <div className="angel-gift-duplicate-items">{data.duplicate.byBadge.map((entry) => <span key={entry.badgeId} aria-label={entry.badgeName}>{entry.imageUrl ? <Image src={entry.imageUrl} alt="" width={22} height={22} unoptimized /> : null}×{entry.quantity}</span>)}</div> : null}<div className="angel-gift-recycle-all"><p>{data.duplicate.recyclableCount > 0 ? `共 ${data.duplicate.recyclableCount} 枚可回收 · 可获得 ${formatFee(data.duplicate.recyclableReward)} 挂号费` : '暂无可回收余药'}</p><button type="button" className="angel-gift-button primary" disabled={!canRecycleAll} onClick={() => setRecycleAllConfirm(campaign.id)}>{recycleBusy ? '回收中…' : '一键回收'}</button></div>{recycleSuccess ? <p className="angel-gift-recycle-success" role="status">{recycleSuccess}</p> : null}<button type="button" className="angel-gift-button secondary" disabled={!canRecycle} onClick={() => void recycle()}>{recycleBusy ? '回收中…' : required ? '回收余药' : '暂不回收'}</button>
          {duplicateArchive.map(round => <div key={round.campaignId} className="angel-gift-duplicate-round">
            <div className="angel-gift-duplicate-round-title"><strong>{round.title}</strong><span>{round.total} 枚</span></div>
            <div className="angel-gift-duplicate-items">{round.byBadge.map(entry => <span key={entry.badgeId} aria-label={entry.badgeName}>{entry.imageUrl ? <Image src={entry.imageUrl} alt="" width={22} height={22} unoptimized /> : null}×{entry.quantity}</span>)}</div>
            <div className="angel-gift-recycle-all"><p>{round.recycleEnabled ? round.recyclableCount > 0 ? `共 ${round.recyclableCount} 枚可回收 · 可获得 ${formatFee(round.recyclableReward)} 挂号费` : `还差 ${Math.max(0, (round.required ?? 0) - round.total)} 份` : round.unavailableReason}</p>{round.recycleEnabled ? <button type="button" className="angel-gift-button primary" disabled={!user || recycleBusy || campaignIsDrawing || !round.recyclableCount} onClick={() => setRecycleAllConfirm(round.campaignId)}>一键回收</button> : null}</div>
          </div>)}
        </section>

        {data.isAuthenticated ? <section className="angel-gift-panel angel-gift-history-panel" aria-labelledby="angel-gift-history-title"><div className="angel-gift-panel-heading"><div><h2 id="angel-gift-history-title">执药记录</h2></div></div>{data.history.length ? <div className="angel-gift-history-list">{data.history.map((item) => <div className="angel-gift-history-row" key={`${item.kind}-${item.id}`}><time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time><span>{item.kind === 'DRAW' ? `−${item.drawCost || 0} 挂号费` : `余药 ×${item.quantity || 0}`}</span><strong aria-label={item.badgeName || undefined}>{item.badgeName ? (('isHiddenBadge' in item && item.isHiddenBadge === true) ? (item.isDuplicate ? '隐藏款 · 余药' : '隐藏款已收藏') : item.isDuplicate ? '余药' : '勋章已收录') : item.result || '—'}</strong>{item.kind === 'RECYCLE' ? <em>+{item.rewardAmount || 0} 挂号费</em> : null}</div>)}</div> : <p className="angel-gift-empty">还没有本期执药记录。</p>}{data.historyHasMore ? <button type="button" className="angel-gift-more-button" disabled={historyBusy} onClick={() => void loadMoreHistory()}>{historyBusy ? '加载中…' : '加载更多记录'}</button> : null}</section> : null}
      </div></> : campaignLoading ? <p className="angel-gift-campaign-loading" role="status" aria-live="polite">正在加载所选主题的奖池与参与记录…</p> : <>{upcomingPreview}<section className="angel-gift-empty-state"><h2>药房尚未开出本期处方</h2><p>当前暂无正在进行的主题，待开始主题仅作为下期预告展示。</p></section></>}

      {cdPreview ? <CdPrizeDetails selection={cdPreview} reduced={reducedMotion}
        onClose={() => { gestures.cancel(); setCdPreview(null) }} deck={deck} overlay={deckSurface} loadedBadgeId={loaded?.disc.badgeId} /> : result && !phase ? null : deckSurface}
      {drawConfirmation ? <DrawConfirmationModal drawCount={drawConfirmation} campaignComplete={campaignComplete} cost={campaign?.drawCost || 0} onCancel={cancelDrawConfirmation} onConfirm={confirmDraw} /> : null}
      {recycleAllConfirm && confirmRecycleData ? <RecycleAllConfirmationModal recyclableCount={confirmRecycleData.recyclableCount} recyclableTypeCount={confirmRecycleData.recyclableTypeCount} rewardAmount={confirmRecycleData.recyclableReward} campaignTitle={confirmedArchiveRound?.title} onCancel={() => setRecycleAllConfirm(null)} onConfirm={() => { const target = recycleAllConfirm; setRecycleAllConfirm(null); void recycleAll(target) }} /> : null}

      {awardHost && awardId && cdDraw?.[0] ? createPortal(<CdPrizeArt prize={cdDraw[0]} play />, awardHost, awardId) : null}
      {result && campaign && cdDraw && !phase ? <ResultModal key={result[0].id} draws={result} cdDraws={cdDraw} duplicateTotal={data.duplicate.total}
        duplicateRequired={data.duplicate.required} theme={cdTheme} themeTitle={campaign.title} reduced={reducedMotion}
        fromStage={awardId !== null && previousAward.current?.id === awardId} attachAward={awardHost && awardId ? attachReceiptAward : undefined}
        deck={cdPreview ? undefined : deck} deckExpanded={!cdPreview && deckOpen} deckSurface={cdPreview ? null : deckSurface}
        onClose={() => dismissResult()} onContinue={() => dismissResult(true)} /> : null}
    </section>
  )
}
