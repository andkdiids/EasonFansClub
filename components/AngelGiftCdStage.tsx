'use client'

import Image from 'next/image'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type MouseEvent, type ReactNode } from 'react'
import { toImageVariantUrl } from '@/lib/image-variants'
import { cdPrizeTierLabel, cdRevealStyle, cdTiming, isHiddenCdBadge, sortCdPrizes, type CdPrize, type CdShelfTheme, type CdTier } from '@/lib/angel-gift-cd'
import { getMuseumFoilMask } from '@/lib/badge-museum-foil-registry'
import { BadgeMuseumPreview, useBadgeMuseumMotion, type BadgeMuseumMotionStatus } from '@/components/BadgeMuseumPreview'
import { createCdAudio } from './angel-gift-cd-audio'
import css from './angelGiftCd.module.css'

type Props = {
  title: string
  prizes: CdPrize[]
  theme: CdShelfTheme
  draw?: readonly CdPrize[] | null
  waiting?: boolean
  paused?: boolean
  reduced?: boolean
  admin?: boolean
  audio: ReturnType<typeof createCdAudio>
  sound: boolean
  onComplete: () => void
  onDetails?: (selection: CdInspectSelection) => void
  borrowedId?: string
  attachAward?: (node: HTMLDivElement | null) => void
  deck?: CdDeckInteraction
}
const ease = (value: number) => 1 - (1 - value) ** 3
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const pad = (value: number) => String(value).padStart(2, '0')
const tau = Math.PI * 2
const swatches = ['#403a32', '#512d30', '#253c43', '#403348', '#383f31', '#5c4034']
export type CdDeckInteraction = {
  dragging: boolean
  canLoad: (prize: CdPrize) => boolean
  canQuickPlay?: (prize:CdPrize)=>boolean
  begin: (event: PointerEvent<HTMLElement>, prize: CdPrize, onLift?: () => void, onRollback?: () => void) => void
  preventDragClick: (event: MouseEvent<HTMLElement>) => void
  load: (prize: CdPrize, trusted: boolean) => void
}
export type CdInspectSelection = { prize: CdPrize; index: number; theme: CdShelfTheme; caseTitle: string; cabinet: boolean; opener: HTMLElement; printSource?: string; origin: { x: number; y: number; width: number; height: number } }
export function createCdInspectSelection(prize: CdPrize, index: number, theme: CdShelfTheme, caseTitle: string, opener: HTMLElement, cabinet = false): CdInspectSelection {
  const origin = (opener.querySelector('[data-cd-case-front]') ?? opener).getBoundingClientRect()
  const print = opener.querySelector<HTMLImageElement>("[data-disc-art]")
  const printSource = print?.naturalWidth ? print.getAttribute("src") || undefined : undefined
  return { prize, index, theme, caseTitle, opener, cabinet, printSource, origin: { x: origin.x, y: origin.y, width: origin.width, height: origin.height } }
}

const Chop = ({ className }: { className?: string }) => <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
  <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth=".8" />
  <circle cx="16" cy="16" r="10.5" stroke="currentColor" strokeWidth=".45" strokeDasharray="1 2" />
  <path d="M16 6.5c.9 5.3 3 7.7 8.5 9.5-5.5 1.8-7.6 4.2-8.5 9.5-.9-5.3-3-7.7-8.5-9.5 5.5-1.8 7.6-4.2 8.5-9.5Z" stroke="currentColor" strokeWidth="1.15" />
  <circle cx="16" cy="16" r="2" fill="currentColor" />
</svg>
function Arrow({ right }: { right?: boolean }) {
  return <svg width="16" height="16" fill="none" viewBox="0 0 24 24" aria-hidden="true"><path d={right ? 'm9 5 7 7-7 7' : 'm15 5-7 7 7 7'} stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

export function CdPrizeArt({ prize, play, admin = false, className = '', waitForGif = false }: { prize: CdPrize; play?: boolean; admin?: boolean; className?: string; waitForGif?: boolean }) {
  const { motion, loaded, failed } = useBadgeMuseumMotion(play && prize.motion ? (prize.badgeId || undefined) : undefined, admin)
  const [imageError, setImageError] = useState('')
  const image = prize.image && prize.image !== imageError ? prize.image : null
  const mask = image && prize.badgeId ? getMuseumFoilMask(image) || image : null
  return <span className={`${css.art} ${className}`} data-cd-prize-type={prize.type} data-disc-motion-ready={motion?.ready || undefined}>
    {image || motion ? <>
      {image ? <Image src={image} alt="" fill sizes="(max-width: 480px) 155px, 240px" unoptimized draggable={false} onError={() => setImageError(prize.image || '')} className={motion?.ready || waitForGif && prize.motion ? css.hiddenPoster : undefined} /> : null}
      {motion ? <Image key={motion.url} src={motion.url} alt="" fill sizes="(max-width: 480px) 155px, 240px" unoptimized draggable={false} onLoad={loaded} onError={failed} className={motion.ready ? undefined : css.hiddenPoster} /> : null}
      {mask && (!waitForGif || !prize.motion || motion?.ready) ? <span className={css.foil} style={{ maskImage: `url("${mask.replace(/["\\]/g, encodeURIComponent)}")`, WebkitMaskImage: `url("${mask.replace(/["\\]/g, encodeURIComponent)}")` }} /> : null}
    </> : <span className={css.icon}>
      {prize.type === 'POINTS' ? <svg viewBox="0 0 96 96" aria-hidden="true" fill="none"><circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="1.4"/><circle cx="48" cy="48" r="34" stroke="currentColor" strokeWidth=".6" strokeDasharray="2 2"/><path d="M48 23c2.2 14 10 22 25 25-15 3-22.8 11-25 25-2.2-14-10-22-25-25 15-3 22.8-11 25-25Z" fill="currentColor" fillOpacity=".18" stroke="currentColor"/><circle cx="48" cy="48" r="6" fill="currentColor"/></svg> : <Chop />}
      {prize.type === 'POINTS' && prize.rewardAmount != null ? <b>{prize.rewardAmount.toLocaleString('zh-CN')}</b> : null}
    </span>}
  </span>
}

function useCdDetailPoster(prize: CdPrize, enabled: boolean) {
  const id = prize.type === 'BADGE' && prize.motion && prize.badgeId && prize.image ? prize.badgeId : undefined
  const { posterUrl } = useBadgeMuseumMotion(enabled ? id : undefined, false, true, true, false)
  const [loadedPoster, setLoadedPoster] = useState<{id: string; url: string} | null>(null)
  useEffect(() => {
    if (!posterUrl || !id) return
    const image = new window.Image()
    let cancelled = false
    image.onload = () => { if (!cancelled) setLoadedPoster({ id, url: posterUrl }) }
    image.src = posterUrl
    return () => { cancelled = true; image.onload = null }
  }, [id, posterUrl])
  return loadedPoster?.id === id ? loadedPoster?.url : undefined
}

export function CdPrizeDetails({ selection, onClose, admin = false, reduced = false, deck, overlay, loadedBadgeId }: { selection: CdInspectSelection; onClose: () => void; admin?: boolean; reduced?: boolean; deck?: CdDeckInteraction; overlay?: ReactNode; loadedBadgeId?: string | null }) {
  const { prize, origin, index, theme, caseTitle, opener, cabinet, printSource: capturedPrintSource } = selection
  const discInPlayer=!!loadedBadgeId && prize.type==='BADGE' && prize.badgeId===loadedBadgeId
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const savedFocus = useRef<HTMLElement | null>(null)
  const complete = useRef(onClose)
  complete.current = onClose
  const timer = useRef(0)
  const initiated = useRef(false)
  const historyKey = useId()
  const [closing, setClosing] = useState(false)
  const [view, setView] = useState<'opening' | 'disc' | 'to-badge' | 'badge' | 'to-disc'>(reduced ? 'disc' : 'opening')
  const [returningBadge, setReturningBadge] = useState(false)
  const detailPoster = useCdDetailPoster(prize, !discInPlayer && !closing)
  const printSource = detailPoster ?? capturedPrintSource
  const inspectionImage = detailPoster ?? (prize.motion ? capturedPrintSource : undefined) ?? prize.image
  const [landingStyle, setLandingStyle] = useState<CSSProperties>()
  const [artAspect, setArtAspect] = useState(1)
  const interactiveBadge = Boolean(prize.badgeId && prize.image)
  // Bare museum art occupies 94% of its stage, then 92% of the art well.
  // Match the original print's full-bleed 1.28 scale when the still badge seats.
  const staticBadge = interactiveBadge
  const discPrintZoom = (staticBadge ? 1.28 / (.94 * .92) : 1.28) * Math.max(artAspect, 1 / artAspect)
  const [motionStatus, setMotionStatus] = useState<BadgeMuseumMotionStatus>('static')
  useEffect(()=>{
    if(!discInPlayer)return
    if(view!=='opening'&&view!=='disc')setView('disc')
    setMotionStatus('static')
  },[discInPlayer,view])
  // Return to the exact captured shelf print before the case travels home.
  // Keep one plate across seating instead of fading back to the shelf poster mid-preview.
  // Mount a still print behind the closed lid. The first open disc and the
  // returned disc now use the same cropped pixels, not poster vs. museum art.
  const nativePrint = staticBadge || view !== 'opening' && view !== 'disc'
  const expanded = !closing && (view === 'to-badge' || view === 'badge')
  // Keep the round and morphing plate static. Authorize and play the original GIF only after the full badge is revealed.
  const playGif = !reduced && !closing && view === 'badge'
  useEffect(() => {
    const next = view === 'opening' ? 'disc' : view === 'to-badge' ? 'badge' : view === 'to-disc' ? 'disc' : null
    if (closing || !next) return
    const timeout = window.setTimeout(() => setView(next), reduced ? 0 : view === 'opening' ? 1140 : 940)
    return () => window.clearTimeout(timeout)
  }, [view, closing, reduced])
  const [sourceStyle] = useState<CSSProperties>(() => {
    const width = Math.min(216, window.innerWidth * .48)
    return {
      "--from-x": "calc(" + (origin.x + origin.width / 2) + "px - 50vw)",
      "--from-y": "calc(" + (origin.y + origin.height / 2) + "px - 49dvh)",
      "--from-scale-x": Math.max(.05, origin.width / width),
      "--from-scale-y": Math.max(.05, origin.height / (width / 1.13)),
      "--sleeve": sleeveColor(prize, swatches[index % swatches.length]),
    } as CSSProperties
  })

  function close(alreadyBack = false) {
    if (initiated.current) return
    initiated.current = true
    if (!alreadyBack && history.state?.ecfcCdInspection === historyKey) history.back()
    const needsMorph = !discInPlayer && (view === 'badge' || view === 'to-badge' || view === 'to-disc')
    setReturningBadge(needsMorph)
    // The live slot can reflow while the dialog is open. The opening snapshot is not a landing target.
    const face = opener.querySelector('[data-cd-case-front]') ?? opener
    const destination = face.isConnected ? face.getBoundingClientRect() : null
    if (destination && destination.width > 0 && destination.height > 0) {
      const width = Math.min(216, window.innerWidth * .48)
      setLandingStyle({
        '--return-x': 'calc(' + (destination.x + destination.width / 2) + 'px - 50vw)',
        '--return-y': 'calc(' + (destination.y + destination.height / 2) + 'px - 49dvh)',
        '--return-scale-x': Math.max(.05, destination.width / width),
        '--return-scale-y': Math.max(.05, destination.height / (width / 1.13)),
      } as CSSProperties)
    }
    setClosing(true)
    timer.current = window.setTimeout(() => complete.current(), reduced ? 0 : view === 'opening' ? 0 : discInPlayer || view === 'disc' ? 900 : 1840)
  }
  const closeAction = useRef(close)
  closeAction.current = close

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    savedFocus.current = opener.isConnected ? opener : document.activeElement as HTMLElement | null
    const originalX = window.scrollX, originalY = window.scrollY
    dialog.showModal()
    closeRef.current?.focus({ preventScroll: true })
    const handleBack = () => {
      if (history.state?.ecfcCdInspection !== historyKey) closeAction.current(true)
    }
    if (matchMedia('(pointer: coarse)').matches && history.state?.ecfcCdInspection !== historyKey) {
      // Same-URL entry lets the mobile/browser back button close the presentation
      // without losing Next.js history metadata or reloading the campaign.
      history.pushState({ ...history.state, ecfcCdInspection: historyKey }, '', location.href)
    }
    window.addEventListener('popstate', handleBack)
    // Body position is restored even if a mobile browser adjusts it for a modal.
    return () => {
      window.clearTimeout(timer.current)
      window.removeEventListener('popstate', handleBack)
      if (dialog.open) dialog.close()
      if (Math.abs(window.scrollY - originalY) > 1) window.scrollTo(originalX, originalY)
      const source = savedFocus.current
      if (source?.isConnected) window.requestAnimationFrame(() => {
        if (source.isConnected && document.activeElement === document.body) source.focus({ preventScroll: true })
      })
    }
  }, [historyKey, opener])

  return <dialog ref={ref} className={css.inspectDialog} style={landingStyle ? { ...sourceStyle, ...landingStyle } : sourceStyle} aria-label={prize.type === 'BADGE' ? prize.title + '勋章收藏卡' : prize.title} data-inspecting="" data-disc-in-player={discInPlayer || undefined} data-closing={closing || undefined} data-returning-badge={returningBadge || undefined} data-reduced={reduced || undefined}
    onCancel={(event) => { event.preventDefault(); close() }}
    onClick={(event) => { if (event.target === event.currentTarget) close() }}>
    <div className={css.inspectFlight} data-inspect-flight="">
      {closing && !reduced && view !== "opening" ? <div className={css.inspectLanding} data-inspect-landing="" aria-hidden="true"><JewelFront prize={prize} palette={swatches[index % swatches.length]} cabinet={cabinet} printSource={printSource} emptyDisc={discInPlayer} /></div> : null}
      <Mystery theme={theme} browsing={{ prize, palette: swatches[index % swatches.length], cabinet, caseTitle, printSource }} showDiscTexture={nativePrint} showDiscFoil emptyDisc={discInPlayer} inspection={discInPlayer ? undefined :
        <div className={css.inspectReel} data-inspect-reel="" data-view={view} data-expanded={expanded || undefined} data-returning-disc={(!closing && view === "to-disc" || closing && returningBadge) || undefined}>
          <div className={css.inspectTexture} style={{'--disc-print-zoom':discPrintZoom} as CSSProperties} data-static-print={staticBadge || undefined} data-native-print={nativePrint || undefined} data-turnable={interactiveBadge && view === 'badge' && !closing || undefined} data-grayscale={cabinet && !prize.owned && prize.type === "BADGE" && !expanded || undefined}
            onPointerDownCapture={deck?.canLoad(prize) && view === 'badge' ? event => {
              if(event.pointerType === 'mouse' && !event.altKey) return
              deck.begin(event,prize,()=>setView(reduced ? 'disc' : 'to-disc'),()=>setView(reduced ? 'badge' : 'to-badge'))
            } : undefined}
            onClickCapture={deck?.preventDragClick}>
            {view === 'opening' && !staticBadge ? null : prize.badgeId && prize.image ? <BadgeMuseumPreview name={prize.title} imageUrl={inspectionImage ?? prize.image} maskUrl={getMuseumFoilMask(prize.image)} motionBadgeId={playGif && prize.motion ? prize.badgeId : undefined} detailMotion adminMotion={admin} hideCaption bareArt onMotionStatus={setMotionStatus} onArtAspect={setArtAspect} onBareTap={view === 'badge' && !closing ? ()=>setView(reduced ? 'disc' : 'to-disc') : undefined} /> : <CdPrizeArt prize={prize} play={playGif && prize.motion} admin={admin} />}
          </div>
          <button type="button" className={css.inspectToggle} aria-label={view === "badge" ? "返回唱片" : "查看完整勋章"}
            data-manual={interactiveBadge && view === 'badge' || undefined}
            disabled={closing || (view !== "disc" && view !== "badge")}
            onPointerDown={deck?.canLoad(prize) && view === 'disc' ? event => deck.begin(event,prize) : undefined}
            onClickCapture={deck?.preventDragClick}
            onClick={() => {
              setView(view === "badge" ? (reduced ? "disc" : "to-disc") : (reduced ? "badge" : "to-badge"))
            }} />
        </div>} />
    </div>
    <div className={css.inspectControls}>
      <button ref={closeRef} type="button" className={css.detailClose} onClick={() => close()} aria-label="关闭奖品详情">×</button>
      {!discInPlayer && playGif && prize.motion && (motionStatus === 'loading' || motionStatus === 'failed') ? <span className={css.peekMotion} role="status">{motionStatus === 'loading' ? '动态素材加载中…' : '暂时无法播放动态素材，此处显示静态封面。'}</span> : null}
      {view === "badge" && !closing ? <>
      {prize.type !== 'BADGE' ? <div className={css.inspectMeta}><strong>{prize.title}</strong></div> : null}
      </> : null}
      {!discInPlayer&&deck&&(deck.canQuickPlay?.(prize)??deck.canLoad(prize)) ? <CdLoadButton deck={deck} prize={prize}
        blocked={closing || (view !== 'disc' && view !== 'badge')}
        onLift={() => { if(view === 'badge') setView(reduced ? 'disc' : 'to-disc') }}
        onRollback={view === 'badge' ? () => setView(reduced ? 'badge' : 'to-badge') : undefined} /> : null}
    </div>
    {overlay}
  </dialog>
}

function CdLoadButton({ deck, prize, blocked, onLift, onRollback }: { deck:CdDeckInteraction; prize:CdPrize; blocked:boolean; onLift:()=>void; onRollback?:()=>void }) {
  return <button type="button" className={css.deckLoadQuick} data-cd-load-quick=""
    aria-label="装入唱片机" aria-disabled={blocked || undefined}
    onPointerDown={event=>{if(!blocked) deck.begin(event,prize,onLift,onRollback)}} onClickCapture={deck.preventDragClick}
    onClick={event=>{if(!blocked){onLift();deck.load(prize,event.nativeEvent.isTrusted)}}}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
      <circle cx="12" cy="12" r="8.3"/><circle cx="12" cy="12" r="1.75"/><path d="M15.4 6.9a5.1 5.1 0 0 1 2.1 3.1M8.6 17.1a5.1 5.1 0 0 1-2.1-3.1" strokeLinecap="round"/>
    </svg>
  </button>
}

export function CdDeckDisc({ prize }: { prize: CdPrize }) {
  return <span className={css.deckDisc} data-deck-disc="" aria-hidden="true"><CdDiscInk prize={prize} /><DiscHub /></span>
}

function CdDiscInk({ prize, cabinet = false, backingOnly = false, printSource, showFoil = false, detailStill = false }: { prize: CdPrize; cabinet?: boolean; backingOnly?: boolean; printSource?: string; showFoil?: boolean; detailStill?: boolean }) {
  const [failed, setFailed] = useState<string[]>([])
  // Badge.iconUrl is the public still poster (last valid frame for a dynamic
  // badge). Never request the separate original GIF for a closed case.
  const source = prize.image && !/\.gif(?:[?#]|$)/i.test(prize.image) ? prize.image : null
  const detailPoster = useCdDetailPoster(prize, detailStill)
  const thumb = printSource ?? detailPoster ?? toImageVariantUrl(source, 'thumb-sm')
  const artwork = thumb && !failed.includes(thumb) ? thumb : source && !failed.includes(source) ? source : null
  const grayscale = cabinet && prize.type === 'BADGE' && !prize.owned
  const foilMask = showFoil && !grayscale && source && prize.badgeId ? getMuseumFoilMask(source) : undefined
  return <span className={css.discInk} data-cd-disc-ink="" data-print-replaced={backingOnly || undefined} data-unowned={grayscale || undefined}>
    {artwork ? <span className={css.discPrintLayer}>
      <Image src={artwork} alt="" fill sizes="(max-width: 480px) 145px, 170px" className={css.printBleed} unoptimized loading={printSource ? "eager" : "lazy"} draggable={false} aria-hidden="true" />
      <Image src={artwork} alt="" fill sizes="(max-width: 480px) 145px, 170px" className={css.printedBadge} data-disc-art="" unoptimized loading={printSource ? "eager" : "lazy"} draggable={false} onError={() => setFailed(current => current.includes(artwork) ? current : [...current, artwork])} />
      {foilMask ? <span className={css.foil} data-disc-foil="" style={{ maskImage: "url(" + JSON.stringify(foilMask) + ")" }} /> : null}
    </span> : backingOnly ? null : <Chop />}
  </span>
}

function spineTitleLength(title: string) {
  return Array.from(title).reduce((length, character) => length + (character.codePointAt(0)! > 255 ? 2 : 1), 0)
}

function JewelEdges({ lid = false, caseTitle }: { lid?: boolean; caseTitle?: string }) {
  return <span className={css.jewelEdges} data-lid-edge={lid || undefined} aria-hidden="true">
    <i>{caseTitle ? <svg className={css.sideStamp} viewBox="0 0 14 164" preserveAspectRatio="none" aria-hidden="true"><text data-cd-spine-title="" x="7" y="82" dominantBaseline="central" textAnchor="middle" transform="rotate(90 7 82)" textLength={spineTitleLength(caseTitle) > 27 ? 138 : undefined} lengthAdjust="spacingAndGlyphs">{caseTitle}</text></svg> : null}</i>
    <i>{caseTitle ? <svg className={css.sideStamp} viewBox="0 0 14 164" preserveAspectRatio="none" aria-hidden="true"><text data-cd-spine-title="" x="7" y="82" dominantBaseline="central" textAnchor="middle" transform="rotate(90 7 82)" textLength={spineTitleLength(caseTitle) > 27 ? 138 : undefined} lengthAdjust="spacingAndGlyphs">{caseTitle}</text></svg> : null}</i>
    <i /><i />
  </span>
}

function DiscHub() {
  return <span className={css.opticalHub} aria-hidden="true" />
}

function sleeveColor(prize: CdPrize, palette: string) {
  return prize.sleeve?.background?.startsWith("#") ? prize.sleeve.background : palette
}

function SleeveImage({ prize }: { prize: CdPrize }) {
  const background = prize.sleeve?.background
  return background && !background.startsWith("#") && !/\.gif(?:[?#]|$)/i.test(background)
    ? <Image src={background} alt="" fill sizes="180px" className={css.sleeveImage} unoptimized draggable={false} loading="lazy" />
    : null
}

function JewelFront({ prize, palette, cabinet = false, hinged = false, printSource, emptyDisc = false, detailStill = false }: { prize: CdPrize; palette: string; cabinet?: boolean; hinged?: boolean; printSource?: string; emptyDisc?: boolean; detailStill?: boolean }) {
  return <span className={css.front} data-cd-case-front="" data-hinged={hinged || undefined} style={{ "--sleeve": sleeveColor(prize, palette) } as CSSProperties}>
    {!hinged ? <SleeveImage prize={prize} /> : null}
    {!hinged ? <span className={css.coverRule} /> : null}
    {!hinged && emptyDisc ? <span className={css.emptyDiscSeat} data-cd-empty-tray="" aria-hidden="true"><span className={css.trayHub}/></span> : null}
    {!hinged && !emptyDisc ? <span className={css.pressedDisc} data-cd-disc="" aria-hidden="true">
      <CdDiscInk prize={prize} cabinet={cabinet} printSource={printSource} detailStill={detailStill} />
      <DiscHub />
      <span className={css.discEtching} />
    </span> : null}
    <span className={css.spine} aria-hidden="true"><svg className={css.caseBrand} viewBox="0 0 12 37" aria-hidden="true"><text data-cd-case-brand="" x="6" y="7" textAnchor="middle"><tspan x="6">E</tspan><tspan x="6" dy="8">C</tspan><tspan x="6" dy="8">F</tspan><tspan x="6" dy="8">C</tspan></text></svg></span>
    <span className={css.glass} />
  </span>
}

export function AngelGiftCdCabinet({ prizes, theme, title, onDetails, borrowedId, loadedBadgeId, deck }: { prizes: CdPrize[]; theme: CdShelfTheme; title: string; onDetails: (selection: CdInspectSelection) => void; borrowedId?: string; loadedBadgeId?: string | null; deck?: CdDeckInteraction }) {
  const cabinetRef = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(3)
  useEffect(() => {
    const cabinet = cabinetRef.current
    if (!cabinet) return
    const resize = () => {
      const w = cabinet.clientWidth
      setColumns(w < 525 ? 3 : Math.max(4, Math.min(8, Math.floor(w / 138))))
    }
    resize()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', resize)
      return () => window.removeEventListener('resize', resize)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(cabinet)
    return () => observer.disconnect()
  }, [])
  const rows = Array.from({ length: Math.ceil(prizes.length / columns) }, (_, row) => prizes.slice(row * columns, (row + 1) * columns))
  const style = { '--shelf-columns':columns, '--background':theme.background, '--light':theme.light, '--accent':theme.accent, '--brightness':theme.brightness } as CSSProperties
  return <div ref={cabinetRef} className={css.archive} data-material={theme.material} style={style} aria-label="本期实体唱片柜">
    <div className={css.archiveTop} aria-hidden="true"><span/><Chop/><span/></div>
    {rows.length ? rows.map((row, rowIndex) => <div className={css.archiveShelf} data-cd-shelf-row={rowIndex} key={row[0].id}>
      {row.map((prize, local) => {
        const i = rowIndex * columns + local
        const empty = !!loadedBadgeId && prize.type === 'BADGE' && prize.badgeId === loadedBadgeId
        return <button key={prize.id} type="button" className={css.archiveCase} data-cabinet-cd={i} data-borrowed={borrowedId === prize.id || undefined}
          aria-label={empty ? `${prize.title}（唱片在播放器中）` : prize.type === 'BADGE' ? `查看${prize.title}勋章卡` : `查看唱片 ${prize.title}`}
          aria-disabled={empty || undefined} data-disc-in-player={empty || undefined}
          onPointerDown={!empty && deck?.canLoad(prize) ? event=>deck.begin(event,prize) : undefined} onClickCapture={deck?.preventDragClick}
          onClick={(event) => { if (!empty) onDetails(createCdInspectSelection(prize, i, theme, title, event.currentTarget, true)) }}>
          <JewelEdges caseTitle={title} /><JewelFront prize={prize} palette={swatches[i % swatches.length]} cabinet emptyDisc={empty} />
        </button>
      })}
    </div>) : <div className={css.archiveEmpty}>本期暂无可陈列唱片</div>}
  </div>
}

function DrawDiscMark() {
  return <span className={css.drawDiscMark} data-draw-disc-mark="" aria-hidden="true" />
}

type MysteryProps = {
  inspection?: ReactNode; showDiscTexture?: boolean; showDiscFoil?: boolean; emptyDisc?: boolean; theme: CdShelfTheme } & (
  { title: string; browsing?: never } |
  { title?: never; browsing: { prize: CdPrize; palette: string; cabinet: boolean; caseTitle: string; printSource?: string } }
)

function Mystery({ title, theme, browsing, inspection, showDiscTexture, showDiscFoil, emptyDisc }: MysteryProps) {
  return <div className={css.mystery}>
    <div className={css.tray} data-inspect-tray={Boolean(browsing) || undefined} data-empty-disc={emptyDisc || undefined}>{browsing ? <SleeveImage prize={browsing.prize} /> : null}<JewelEdges caseTitle={browsing?.caseTitle ?? title} /><span className={css.trayHub} aria-hidden="true" />{!emptyDisc?<div className={css.disc} data-printed={Boolean(browsing) || undefined}>{browsing ? <CdDiscInk prize={browsing.prize} cabinet={browsing.cabinet} backingOnly={showDiscTexture} printSource={browsing.printSource} showFoil={showDiscFoil} /> : null}<DiscHub />{browsing ? <span className={css.discEtching} /> : null}</div>:null}{inspection}</div>
    <div className={css.lid} data-inspect-lid={Boolean(browsing) || undefined}>
      <JewelEdges lid />
      {browsing ? <JewelFront prize={browsing.prize} palette={browsing.palette} cabinet={browsing.cabinet} hinged /> : <>
        {theme.mysteryCover ? <Image className={css.mysteryBackdrop} src={theme.mysteryCover} alt="" fill sizes="220px" unoptimized /> : null}
        <div className={css.mysteryCover}>
          <DrawDiscMark />
          <span className={css.mysteryTitle} data-draw-case-title="" data-long-title={title && title.length > 22 || undefined}>{title}</span>
        </div>
      </>}
    </div>
  </div>
}

export function CdResultCaseFace({ prize, index, title }: { prize: CdPrize; index: number; title: string }) {
  return <span className={css.resultCaseFace} aria-hidden="true"><JewelEdges caseTitle={title} /><JewelFront prize={prize} palette={swatches[index % swatches.length]} /></span>
}

/** Receipt cases share the preview's optical tray, lid, ink, masking and reverse-morph timing. */
export function CdResultJewel({ prize, index, title, theme, reduced, artHost, fromStage, sealing, deck }: {
  prize: CdPrize; index: number; title: string; theme: CdShelfTheme; reduced: boolean
  artHost?: (node: HTMLDivElement | null) => void; fromStage?: boolean; sealing?: boolean; deck?: CdDeckInteraction
}) {
  const [view, setView] = useState<'disc' | 'to-badge' | 'badge' | 'to-disc'>(() => fromStage && prize.type === 'BADGE' && !!prize.image && !reduced ? 'badge' : 'disc')
  const [mounting, setMounting] = useState(view === 'badge')
  const expanded = view === 'badge' || view === 'to-badge'
  const isBadge = prize.type === 'BADGE' && !!prize.image
  const palette = swatches[index % swatches.length]
  const canLoad = deck?.canLoad(prize) ?? false
  const transitioning = !!sealing || mounting || (view !== 'disc' && view !== 'badge')
  const fold = () => { if(view === 'badge') setView(reduced ? 'disc' : 'to-disc') }
  const restoreBadge = view === 'badge' ? () => setView(reduced ? 'badge' : 'to-badge') : undefined
  useEffect(() => {
    if (!mounting || sealing) return
    const timer = window.setTimeout(() => { setMounting(false); setView('to-disc') }, 460)
    return () => window.clearTimeout(timer)
  }, [mounting, sealing])
  useEffect(() => {
    if (sealing && expanded) { setMounting(false); setView(reduced ? 'disc' : 'to-disc'); return }
    const target = view === 'to-badge' ? 'badge' : view === 'to-disc' ? 'disc' : null
    if (!target) return
    const timer = window.setTimeout(() => setView(target), reduced ? 0 : 940)
    return () => window.clearTimeout(timer)
  }, [expanded, reduced, sealing, view])
  return <div className={`${css.resultJewel} ${css.inspectFlight}`} data-result-disc="" data-reduced={reduced || undefined} data-expanded={expanded || undefined} data-sealing={sealing || undefined}
    style={{ '--sleeve': sleeveColor(prize, palette) } as CSSProperties}>
    <Mystery theme={theme} browsing={{ prize, palette, cabinet: false, caseTitle: title }} showDiscTexture={isBadge && view !== 'disc'} showDiscFoil />
    {isBadge ? <div className={css.resultReelPlane} data-result-reel-plane="">
      <div className={css.inspectReel} data-view={view} data-expanded={expanded || undefined} data-returning-disc={view === 'to-disc' || undefined}>
        <div className={css.inspectTexture} data-native-print={view !== 'disc' || undefined}>
          {artHost ? <div className={css.resultAwardHost} ref={artHost} /> : <CdPrizeArt prize={prize} play />}
        </div>
        <button type="button" className={css.inspectToggle} disabled={!canLoad && transitioning} aria-disabled={canLoad && transitioning || undefined}
          style={view === 'disc' || view === 'badge' ? undefined : { pointerEvents: 'none' }}
          aria-label={expanded ? '恢复圆形唱片' : '查看完整勋章'}
          onPointerDown={canLoad && !transitioning ? event => deck?.begin(event,prize,fold,restoreBadge) : undefined} onClickCapture={deck?.preventDragClick}
          onClick={() => {if(!transitioning)setView(expanded ? reduced ? 'disc' : 'to-disc' : reduced ? 'badge' : 'to-badge')}} />
      </div>
    </div> : null}
    {deck && (deck.canQuickPlay?.(prize)??canLoad) ? <CdLoadButton deck={deck} prize={prize} blocked={transitioning} onLift={fold} onRollback={restoreBadge} /> : null}
  </div>
}

function batchStyle(prize: CdPrize, theme: CdShelfTheme): CSSProperties {
  return { '--batch-ink': isHiddenCdBadge(prize) ? '#ffd48e' : theme.tiers[prize.rarity ?? 'white'].color } as CSSProperties
}

function BatchReveal({ draw, theme, admin, sound, audio, onComplete }: { draw: readonly CdPrize[]; theme: CdShelfTheme; admin: boolean; sound: boolean; audio: Props['audio']; onComplete: () => void }) {
  const [open, setOpen] = useState<number[]>([])
  const [auto, setAuto] = useState(false)
  const pending = draw.findIndex((_, index) => !open.includes(index))
  function reveal(index: number) {
    if (open.includes(index)) return
    setOpen((current) => current.includes(index) ? current : [...current, index])
    if (sound) { audio.open(); audio.reveal(isHiddenCdBadge(draw[index]) ? 'gold' : draw[index].rarity ?? 'white') }
  }
  useEffect(() => {
    if (!auto || pending < 0) return
    const timer = window.setTimeout(() => reveal(pending), (isHiddenCdBadge(draw[pending]) || draw[pending].rarity === 'gold') ? 550 : 295)
    return () => window.clearTimeout(timer)
    // The next pending slot drives the shared reveal queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, pending, draw])
  return <section className={css.batch} aria-label="逐盘揭晓实际抽奖结果">
    <header><h3>本次收藏 · {draw.length} 张</h3></header>
    <div className={css.batchGrid} data-size={draw.length}>
      {draw.map((prize, index) => {
        const revealed = open.includes(index)
        return <button type="button" key={prize.id} className={css.batchCard} data-revealed={revealed || undefined} data-tier={revealed ? isHiddenCdBadge(prize) ? 'hidden' : prize.rarity ?? 'white' : undefined} style={revealed ? batchStyle(prize, theme) : undefined} aria-label={revealed ? prize.title : `揭晓唱片 ${index + 1}`} onClick={() => reveal(index)}>
          <span className={css.batchNumber}>{pad(index + 1)}</span>
          {revealed ? <><span className={css.miniDisc} /><CdPrizeArt prize={prize} admin={admin} play={index === open.at(-1)} />{prize.type !== 'BADGE' ? <strong>{prize.title}</strong> : null}<span className={css.miniTier}>{cdPrizeTierLabel(prize)}</span></> : <DrawDiscMark />}
        </button>
      })}
    </div>
    <footer>
      <button type="button" onClick={() => setAuto((current) => !current)} disabled={pending < 0}>{auto ? '暂停逐张揭晓' : '依次揭晓'}</button>
      <button type="button" onClick={() => { if (pending < 0) onComplete(); else { setAuto(false); setOpen(draw.map((_, index) => index)) } }}>{pending < 0 ? '查看执药结果' : '全部揭晓'}</button>
    </footer>
  </section>
}

function SceneParticles({ canvas, active, time, strength, tier, theme, visible }: {
  canvas: HTMLCanvasElement; active: boolean; time: number; strength: number; tier: CdTier; theme: CdShelfTheme; visible: boolean
}) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width, h = canvas.height
  if (!w || !h) return
  ctx.clearRect(0, 0, w, h)
  if (!visible || (!theme.dust && (!active || !theme.particles))) return
  const cx = w * .5, cy = h * .43, unit = Math.min(w, h)
  const n = active && theme.particles ? (tier === 'gold' ? 78 : tier === 'purple' ? 65 : 54) : 22
  const color = active && strength > .08 ? theme.tiers[tier].color : theme.light
  if (theme.dust || active) {
    ctx.fillStyle = color
    for (let i = 0; i < n; i++) {
      const a = i * 2.399963 + time * (active ? .58 + strength : .04)
      const u = (i * 173 % 997) / 997
      const v = (i * 349 % 991) / 991
      const r = (u + .09) * unit * (active ? .52 : .82)
      const wave = .5 + .5 * Math.sin(time * .6 + i)
      const x = active ? cx + Math.cos(a) * r * (1 + strength * .55) : w * u + Math.sin(a) * 8
      const y = active ? cy + Math.sin(a) * r * (.49 + .14 * v) : h * (.15 + v * .62) + Math.cos(a) * 10
      const radius = (.55 + v * 1.6) * (active ? 1 + strength * .85 : .75)
      ctx.globalAlpha = (.13 + wave * .38) * (active ? .45 + strength * .55 : .65)
      ctx.beginPath(); ctx.arc(x, y, radius, 0, tau); ctx.fill()
      if (active && tier === 'gold' && i % 13 === 0 && strength > .2) {
        ctx.save(); ctx.translate(x, y); ctx.rotate(a)
        ctx.strokeStyle = color; ctx.lineWidth = 1
        ctx.beginPath(); ctx.moveTo(-8, 0); ctx.quadraticCurveTo(-2, -5, 8, 0); ctx.quadraticCurveTo(0, 5, -8, 0); ctx.stroke()
        ctx.restore()
      }
    }
  }
  if (active && strength > .05) {
    const blue = tier === 'blue', purple = tier === 'purple', gold = tier === 'gold'
    ctx.strokeStyle = color
    if (theme.galaxy) {
      const count = gold ? 5 : purple ? 4 : blue ? 2 : 1
      for (let ring = 0; ring < count; ring++) {
        ctx.globalAlpha = strength * (gold ? .3 : .21) / (1 + ring * .22)
        ctx.lineWidth = ring === 0 ? 2 : 1
        ctx.beginPath()
        const size = unit * strength * (.14 + ring * .072)
        ctx.ellipse(cx, cy, size, size * (.24 + ring * .06), -.21, time * 2.2 + ring * .9, time * 2.2 + 5.18 + ring * .9)
        ctx.stroke()
      }
    }
    if (theme.meteor && (blue || purple || gold)) {
      const count = gold ? 9 : purple ? 6 : 3
      for (let i = 0; i < count; i++) {
        const t = (time * (.54 + i * .021) + i * .31) % 1
        const x = w * (1 - t) + (i % 3) * w * .11
        const y = h * (t * .6 + i * .037 - .18)
        const gradient = ctx.createLinearGradient(x, y, x + w * .17, y - h * .18)
        gradient.addColorStop(0, color); gradient.addColorStop(1, 'transparent')
        ctx.strokeStyle = gradient
        ctx.globalAlpha = strength * Math.sin(t * Math.PI) * (gold ? .67 : .46)
        ctx.lineWidth = gold ? 2.2 : 1.6
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w * .17, y - h * .18); ctx.stroke()
      }
    }
  }
  ctx.globalAlpha = 1
}

export function AngelGiftCdStage({ title, prizes, theme, draw, waiting = false, paused = false, reduced = false, admin = false, audio, sound, onComplete, onDetails, borrowedId, attachAward, deck }: Props) {
  const ordered = useMemo(() => sortCdPrizes(prizes), [prizes])
  const stage = useRef<HTMLElement>(null)
  const transport = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const camera = useRef<HTMLDivElement>(null)
  const lens = useRef<HTMLDivElement>(null)
  const jewel = useRef<HTMLDivElement>(null)
  const award = useRef<HTMLDivElement>(null)
  const slots = useRef(new Map<string, HTMLButtonElement>())
  const [index, setIndex] = useState(0)
  const reducedIndex = reduced ? index : 0
  const indexRef = useRef(0)
  const soloRef = useRef(false)
  const [visible, setVisible] = useState(false)
  const [foreground, setForeground] = useState(true)
  const [focusLock, setFocusLock] = useState(false)
  const [batch, setBatch] = useState(false)
  const [solo, setSolo] = useState(false)
  const [visibleDraw, setVisibleDraw] = useState(false)
  const [moment, setMoment] = useState('IDLE')
  const position = useRef(0)
  const goal = useRef(0)
  const manualUntil = useRef(0)
  const deckDragging = useRef(false)
  deckDragging.current = deck?.dragging ?? false
  const blockClick = useRef(false)
  const complete = useRef(onComplete)
  complete.current = onComplete
  const pointer = useRef<{ id: number; x: number; y: number; start: number; last: number; stamp: number; velocity: number; stepPx: number; axis?: 'x' | 'y' } | null>(null)
  const timeline = useRef({ key: '', elapsed: 0, step: '', completed: false, tick: 0 })
  const key = draw?.map((entry) => entry.id).join('/') || ''
  const { hidden, tier } = cdRevealStyle(draw)
  const timing = useMemo(() => cdTiming(theme, tier), [theme, tier])
  const max = Math.max(0, ordered.length - 1)

  useEffect(() => {
    const element = stage.current
    if (!element) return
    let inside = true
    const sync = () => setVisible(inside && !document.hidden)
    const focus = () => setForeground(document.hasFocus())
    const blur = () => {
      setForeground(false)
      if (pointer.current) {
        pointer.current = null
        goal.current = Math.round(position.current)
      }
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => { inside = entry.isIntersecting; sync() }, { threshold: 0 })
    observer?.observe(element)
    sync()
    focus()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', focus)
    window.addEventListener('blur', blur)
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', focus)
      window.removeEventListener('blur', blur)
    }
  }, [])

  useEffect(() => {
    if (!canvas.current || !stage.current) return
    const element = stage.current, surface = canvas.current
    const size = () => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1)
      surface.width = Math.ceil(element.clientWidth * dpr)
      surface.height = Math.ceil(element.clientHeight * dpr)
    }
    size()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', size); return () => window.removeEventListener('resize', size) }
    const observer = new ResizeObserver(size)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    timeline.current = { key, elapsed: 0, step: '', completed: false, tick: 0 }
    setBatch(false)
    setSolo(false)
    setVisibleDraw(false)
    soloRef.current = false
    setMoment(key ? 'ACCELERATING' : 'RESTORING')
    if (key && reduced) complete.current()
  }, [key, reduced])

  useEffect(() => {
    if (!key || visible || reduced) return
    const fallback = window.setTimeout(() => {
      const bounds = stage.current?.getBoundingClientRect()
      const offscreen = !bounds || bounds.bottom <= 0 || bounds.top >= (window.visualViewport?.height ?? window.innerHeight)
      // A user may keep a draw button visible while the shelf is out of view.
      // Do not wait for a non-rendering timeline before showing the committed result.
      if (offscreen && !document.hidden) complete.current()
    }, 190)
    return () => window.clearTimeout(fallback)
  }, [key, reduced, visible])

  useEffect(() => {
    let frame = 0
    let before = 0
    let nextIdle = 0
    const initial = performance.now()
    const nodes = slots.current
    const previousRackPose = new WeakMap<HTMLButtonElement, string>()
    const transportStyle = transport.current?.style
    const styles = lens.current?.style
    const cam = camera.current?.style
    const c = canvas.current
    const j = jewel.current?.style
    const a = award.current?.style
    const t = timeline.current
    const active = Boolean(key)
    let idleSign = goal.current >= max ? -1 : 1
    function render(now: number) {
      const elapsed = before > 0 ? Math.max(0, (now - before) / 1000) : .016
      const dt = Math.min(.05, elapsed)
      before = now
      // Time-based reveals remain the same length on slower WebKit/GPU paths.
      // The effect resets its local clock when visibility changes, so hidden time never advances it.
      if (active && !t.completed) t.elapsed += Math.min(.23, elapsed)
      const seconds = t.elapsed
      const resultReady = active && seconds >= timing.end
      let cursor = goal.current
      let drawDim = 0, charge = 0, ink = 0, lift = 0, hinge = 0, shown = 0, flutter = 0
      let step = pointer.current?.axis === 'x' ? 'BROWSING' : 'IDLE'
      if (active) {
        const rad = theme.tiers[tier].intensity
        const acceleration = clamp(seconds / timing.flip)
        const extraction = ease(clamp((seconds - timing.flip) / (timing.extraction - timing.flip)))
        const colorReady = clamp((seconds - timing.reveal) / .24)
        const light = clamp((seconds - timing.extraction) / (timing.warm - timing.extraction))
        const opening = ease(clamp((seconds - timing.open) / (timing.disc - timing.open)))
        const orbitReady = Math.min(.48, (timing.launch - timing.disc) * .56)
        const eject = clamp((seconds - timing.disc - orbitReady) / (timing.launch - timing.disc - orbitReady))
        const separation = clamp(seconds / timing.extraction)
        const goldWait = tier === 'gold' ? clamp((seconds - timing.warm) / (timing.reveal - timing.warm)) : 0
        lift = extraction
        hinge = opening
        shown = ease(eject) + Math.sin(eject * Math.PI) * .08
        charge = (light * .68 + opening * .23) * (1 - clamp(eject) * .37)
        ink = Math.max(colorReady * rad, goldWait * .20)
        drawDim = (separation * .36 + extraction * .16) * (1 - ink * .42)
        flutter = acceleration * (1 - extraction) * Math.sin(seconds * (16 + acceleration * 19))
        if (max > 0) cursor = clamp(goal.current + flutter * Math.min(1.45, max), 0, max)
        if (seconds < timing.flip) step = 'ACCELERATING'
        else if (seconds < timing.flip + .15) step = 'SELECTING'
        else if (seconds < timing.extraction) step = 'EXTRACTING'
        else if (seconds < timing.warm) step = 'CHARGING'
        else if (seconds < timing.open) step = 'RARITY_REVEAL'
        else if (seconds < timing.disc) step = 'OPENING'
        else if (seconds < timing.disc + orbitReady * .5) step = 'DISC_SPINNING'
        else if (seconds < timing.disc + orbitReady) step = 'GALAXY_FORMING'
        else if (!resultReady) step = 'REWARD_EJECTING'
        else step = 'RESULT'
        if (step !== t.step && sound) {
          if (step === 'EXTRACTING') audio.extract()
          if (step === 'OPENING') audio.open()
          if (step === 'DISC_SPINNING') audio.spin()
          if (step === 'GALAXY_FORMING') audio.reveal(tier)
        }
        if (step === 'ACCELERATING' && sound && t.tick <= seconds) { audio.flip(); t.tick = seconds + (.19 - acceleration * .115) }
        if (shown > .13 && !t.completed && !soloRef.current) {
          soloRef.current = true
          if (draw?.length === 1) setSolo(true)
          else setVisibleDraw(true)
        }
        if (resultReady && !t.completed) {
          t.completed = true
          if (draw && draw.length > 1) setBatch(true)
          else complete.current()
        }
      } else if (visible && foreground && !reduced && ordered.length > 1 && !waiting && !paused && !focusLock && !pointer.current && !deckDragging.current && now >= manualUntil.current) {
        if (!nextIdle) nextIdle = now + theme.idleInterval
        transportStyle?.setProperty('--progress', String(clamp(1 - (nextIdle - now) / theme.idleInterval)))
        if (now >= nextIdle) {
          if (goal.current >= max) idleSign = -1
          if (goal.current <= 0) idleSign = 1
          goal.current = clamp(Math.round(goal.current + idleSign), 0, max)
          cursor = goal.current
          nextIdle = now + theme.idleInterval
        }
      } else {
        nextIdle = 0
        transportStyle?.setProperty('--progress', '0')
      }
      if (t.step !== step) { t.step = step; setMoment(step) }
      position.current = reduced || Math.abs(cursor - position.current) < .005 ? cursor : position.current + (cursor - position.current) * (1 - Math.exp(-dt * (pointer.current?.axis === 'x' ? 38 : active ? 17 : 7.8)))
      const rounded = clamp(Math.round(position.current), 0, max)
      if (rounded !== indexRef.current) { indexRef.current = rounded; setIndex(rounded) }

      const separation = active ? lift : 0
      const drift = reduced || Math.abs(cursor - position.current) < .04 ? 0 : Math.sin((now - initial) / 4200) * .7
      nodes.forEach((node) => {
        const i = Number(node.dataset.cdIndex)
        const offset = i - position.current
        const depth = Math.abs(offset)
        const sign = Math.sign(offset)
        const spread = 18 + separation * 8
        const x = sign * (depth * 31 + Math.min(1, depth) * spread)
        const y = -Math.min(depth, 4) * (8 + separation * 2)
        const z = -depth * 41
        const rotateY = sign * Math.min(56, depth * 24 + separation * 17)
        const pitch = -10 - Math.min(depth, 4) * 6 - (active ? 12 * flutter : 0)
        // No redundant DOM writes while the shelf is stationary; particles and input remain display-rate.
        const poseKey = [offset, separation, pitch + drift].join(":")
        if (previousRackPose.get(node) === poseKey) return
        previousRackPose.set(node,poseKey)
        node.style.transform = `translate3d(calc(${x}% * var(--rack-spread)), ${y}%, ${z}px) rotateX(${pitch + drift}deg) rotateY(${rotateY}deg) rotateZ(${sign * Math.min(depth, 4) * -3}deg)`
        const layer = String(90 - Math.round(depth * 13))
        if (node.style.zIndex !== layer) node.style.zIndex = layer
        // Opacity and filters on the case itself flatten its 3D descendants.
        // Apply lighting to the individual faces, not to their shared 3D parent.
        node.style.setProperty('--case-opacity', String(clamp(1 - depth * .075) * (1 - separation * .48)))
        node.style.setProperty('--case-brightness', String(Math.max(.64, 1 - depth * .105)))
        node.style.setProperty('--shadow-width', String(1 + Math.abs(Math.sin(rotateY * Math.PI / 180)) * .28))
        node.style.setProperty('--shadow-shift', `${sign * depth * 1.4}%`)
      })
      cam?.setProperty('--push', String(1 + lift * .12))
      cam?.setProperty('--shade', String(drawDim))
      styles?.setProperty('--charge', String(charge))
      styles?.setProperty('--ink', String(ink))
      j?.setProperty('--lift', String(lift))
      j?.setProperty('--hinge', String(hinge))
      j?.setProperty('--disc-y', String(-22 * hinge))
      j?.setProperty('--disc-spin', String(Math.max(0, seconds - timing.open) * 228 * theme.spin))
      j?.setProperty('--case-fade', String(1 - shown * .80))
      a?.setProperty('--award', String(shown))
      a?.setProperty('--award-opacity', String(clamp(shown * 2.5)))
      if (c && !reduced && !paused) SceneParticles({ canvas: c, active, time: active ? seconds : (now - initial) / 1000, strength: active ? Math.max(ink * .91, charge * .58) : 0, tier, theme, visible })
      if (visible && !resultReady && !paused && (!reduced || active)) frame = requestAnimationFrame(renderSafely)
    }
    function renderSafely(now: number) {
      try { render(now) }
      catch {
        // A rendering failure may skip the show, never the server-committed result.
        if (active && !t.completed) { t.completed = true; complete.current() }
      }
    }
    if (!active || visible || reduced) renderSafely(initial)
    return () => cancelAnimationFrame(frame)
  }, [audio, draw, focusLock, foreground, key, max, ordered, paused, reduced, reducedIndex, sound, theme, tier, timing, visible, waiting])

  function go(value: number) {
    if (key || waiting || paused || ordered.length < 2) return
    manualUntil.current = performance.now() + 3900
    goal.current = clamp(Math.round(value), 0, max)
    if (reduced || !visible) { position.current = goal.current; indexRef.current = goal.current; setIndex(goal.current) }
    if (sound && !reduced) { audio.prepare(); audio.flip() }
  }
  function grab(event: PointerEvent<HTMLDivElement>) {
    if (key || waiting || paused || ordered.length < 2 || !event.isPrimary || event.button !== 0) return
    blockClick.current = false
    manualUntil.current = performance.now() + 3900
    // Hold the projection under the pointer. The previous glide may still
    // be settling when a touch starts on a neighboring CD.
    goal.current = position.current
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: position.current, last: event.clientX, stamp: performance.now(), velocity: 0, stepPx: Math.max(1,event.currentTarget.clientWidth * .22) }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const state = pointer.current
    if (!state || state.id !== event.pointerId) {
      if (event.pointerType === 'mouse' && !key && !reduced) {
        const b = event.currentTarget.getBoundingClientRect()
        camera.current?.style.setProperty('--mouse', String(clamp((event.clientX - b.left) / b.width) - .5))
      }
      return
    }
    const dx = event.clientX - state.x, dy = event.clientY - state.y
    if (!state.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 7) {
      state.axis = Math.abs(dx) > Math.abs(dy) * 1.17 ? 'x' : 'y'
      if (state.axis === 'x') event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (state.axis !== 'x') return
    blockClick.current = true
    const now = performance.now()
    state.velocity = now - state.stamp > 90 ? 0 : (event.clientX - state.last) / Math.max(10, now - state.stamp)
    state.stamp = now; state.last = event.clientX
    manualUntil.current = now + 3900
    goal.current = clamp(state.start - dx / state.stepPx, 0, max)
    if (reduced) { position.current = goal.current; indexRef.current = Math.round(goal.current); setIndex(indexRef.current) }
  }
  function release(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const state = pointer.current
    if (!state || state.id !== event.pointerId) return
    pointer.current = null
    if (state.axis !== 'x') return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    const drift = cancelled || performance.now() - state.stamp > 85 ? 0 : clamp(state.velocity, -1.4, 1.4) * .34
    go(goal.current - drift)
    window.setTimeout(() => { blockClick.current = false }, 0)
  }

  const current = ordered[index]
  const radius = Math.floor(theme.density / 2) + 1
  const material = theme.material
  const rangeStart = Math.max(0, index - radius)
  const displayed = ordered.slice(rangeStart, index + radius + 1)
  const stageStyle = { '--light': theme.light, '--background': theme.background, '--accent': theme.accent, '--brightness': theme.brightness, '--cover-size': theme.coverSize, '--tier': theme.tiers[tier].color } as CSSProperties
  const drawRunning = Boolean(key)
  const showControls = !drawRunning && !waiting && !paused
  return <section ref={stage} className={css.stage} style={stageStyle} aria-label="天使的礼物 CD 收藏架" data-stage={moment} data-material={material} data-animate={visible && !reduced && !paused} data-hidden-draw={hidden || undefined} data-drawing={drawRunning || undefined}>
    <div className={css.chamber} ref={camera}>
      {theme.backgroundImage ? <Image className={css.chamberImage} src={theme.backgroundImage} alt="" fill sizes="(max-width: 650px) 100vw, 680px" unoptimized /> : null}
      <div className={css.arch} />
      <div className={css.wall} />
      <div className={css.ambient} />
      <div className={css.lightBar} />
      <div className={css.shelfBack}/>
      <div className={css.shelfBase}/>
      <div className={css.shelfEdge}><span/><Chop/><span/></div>
      <div className={css.head}><span className={css.label}>唱片收藏柜</span></div>
      <div className={css.track} data-cd-track="" data-empty={!ordered.length || undefined}
        onPointerDown={grab} onPointerMove={move} onPointerUp={(event) => release(event)}
        onPointerCancel={(event) => release(event, true)}
        onPointerLeave={(event) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) release(event, true); camera.current?.style.setProperty('--mouse', '0') }}
        onKeyDown={(event) => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); go(index + (event.key === 'ArrowRight' ? 1 : -1)) } }}
        onFocus={(event) => setFocusLock(event.target.matches(':focus-visible'))} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusLock(false) }}>
        {displayed.map((prize, local) => {
          const i = rangeStart + local, offset = i - index
          return <button type="button" key={prize.id} data-cd-index={i} className={css.album} disabled={!showControls} tabIndex={i === index && showControls ? 0 : -1}
            data-active={i === index || undefined} data-borrowed={borrowedId === prize.id || undefined}
            style={{ '--initial-x': `${offset * 25}%`, '--initial-y': `${-Math.abs(offset) * 8}%`, '--initial-z': `${-Math.abs(offset) * 49}px`, '--initial-roll': `${Math.sign(offset) * Math.min(62, Math.abs(offset) * 28)}deg`, zIndex: 90 - Math.abs(offset) * 13 } as CSSProperties}
            ref={(node) => { if (node) slots.current.set(prize.id, node); else slots.current.delete(prize.id) }}
            aria-label={`查看奖品 ${prize.title}`}
            onPointerDown={deck?.canLoad(prize) && i === index ? event=>{
              if(!(event.target instanceof Element) || !event.target.closest('[data-cd-rack-grip]'))return
              event.stopPropagation()
              goal.current = position.current
              manualUntil.current = performance.now() + 4500
              deck.begin(event,prize)
            } : undefined} onClickCapture={deck?.preventDragClick}
            onClick={(event) => {
              if (blockClick.current || !onDetails) return
              const source = event.currentTarget
              goal.current = position.current
              manualUntil.current = performance.now() + 3900
              if (sound && !reduced) { audio.prepare(); audio.open() }
              onDetails(createCdInspectSelection(prize, i, theme, title, source))
            }}
          ><JewelEdges caseTitle={title} /><JewelFront prize={prize} palette={swatches[i % swatches.length]} detailStill={i === index && showControls && visible && foreground} />{deck?.canLoad(prize) && i === index ? <span className={css.deckGrip} data-cd-rack-grip="" aria-hidden="true" /> : null}</button>
        })}
        {!ordered.length ? <div className={css.empty}><Chop /><span>本期暂无可展示藏品</span></div> : null}
      </div>
    </div>
    <div className={css.lens} ref={lens} />
    <canvas className={css.particles} ref={canvas} aria-hidden="true" />
    {drawRunning ? <>
      <div className={css.flyingCase} ref={jewel} aria-hidden="true"><Mystery theme={theme} title={title} /></div>
      <div className={css.flyingPrize} ref={award} aria-hidden="true">{solo && draw?.[0] ? <>{attachAward ? <div ref={attachAward} className={css.stageAwardHost} /> : <CdPrizeArt prize={draw[0]} admin={admin} play={visible && !reduced} />}<span>{cdPrizeTierLabel(draw[0])}{draw[0].type === 'BADGE' ? '' : ' · ' + draw[0].title}</span></> : null}
        {visibleDraw && draw && draw.length > 1 && !batch ? <div className={css.fan} data-fan-size={draw.length}>
          {draw.map((prize, i) => <span key={prize.id} style={{ '--fan-index': (i % 5) - 2, '--fan-row': Math.floor(i / 5), '--fan-delay': `${i * 23}ms` } as CSSProperties}><DrawDiscMark /></span>)}
        </div> : null}
      </div>
    </> : null}
    {batch && draw && !reduced ? <BatchReveal draw={draw} theme={theme} admin={admin} sound={sound} audio={audio} onComplete={onComplete} /> : null}
    <div ref={transport} className={css.navigation} data-quiet={!showControls || undefined} data-auto={showControls && visible && foreground && !reduced && ordered.length > 1}>
      <button type="button" onClick={() => go(index - 1)} disabled={!showControls || index <= 0} aria-label="上一张 CD"><Arrow /></button>
      <div className={css.readout}>
        <span className={css.label}>{drawRunning ? '正在揭晓礼物' : waiting ? '正在确认执药结果' : theme.label || title}</span>
        <strong>{drawRunning ? '收藏正在揭晓' : waiting ? '请稍候' : (current?.type === 'BADGE' ? '本期收藏' : current?.title) || '天使的礼物'}</strong>
        <span className={css.count}>{ordered.length ? `${pad(index + 1)} / ${pad(ordered.length)}` : '—'} <i /> {drawRunning ? '请稍候' : reduced || ordered.length < 2 ? '点按开盒' : '自动翻阅 · 点按开盒'}</span>
        {!reduced && ordered.length > 1 ? <span aria-hidden="true" className={css.progressRail}><i /></span> : null}
      </div>
      <button type="button" onClick={() => go(index + 1)} disabled={!showControls || index >= max} aria-label="下一张 CD"><Arrow right /></button>
    </div>
  </section>
}
