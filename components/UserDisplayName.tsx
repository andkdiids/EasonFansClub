'use client'

import Link from 'next/link'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { EquippedBadgeView } from '@/lib/badge-types'
import { getBadgeStaticUrl } from '@/lib/badge-static-url'
import { recoverStaticBadge } from '@/lib/badge-static-recovery'
import { showPostProfileCard, validPostProfileIdentity, type PostProfileIdentity } from '@/lib/post-profile-card'
import { useAccountMediaURL } from '@/components/WebAccountMedia'
import { getBadgeNicknameShineColor, isBadgeNicknameShineEnabled, normalizeBadgeColor } from '@/lib/badge-types'

export type UserDisplayNameBadge = EquippedBadgeView

type UserDisplayNameProps = {
  name: string
  uid?: number | null
  href?: string | null
  postProfileCard?: PostProfileIdentity
  badge?: UserDisplayNameBadge | null
  badges?: UserDisplayNameBadge[] | null
  showBadge?: boolean
  showBadgeName?: boolean
  badgeInteraction?: 'interactive' | 'static'
  /** One truly static badge on high-frequency scrolling surfaces. */
  badgePresentation?: 'summary'
  compact?: boolean
  showBadgeIcon?: boolean
  showName?: boolean
  badgeTail?: ReactNode
  profileBadgeDetails?: boolean
  /** Optional per-context display cap; omitted means show every equipped badge. */
  maxDisplay?: number
  className?: string
  nameClassName?: string
}

const GOLD_START = '#b88a3b'
const GOLD_MID = '#f3d98b'
const BADGE_TEXT_FALLBACK = '#f3d98b'
const BADGE_TEXT_HIGHLIGHT = '#fff7c9'
type BadgeNicknameStyle = CSSProperties & {
  '--badge-shine-color'?: string
}
type BadgeTextStyle = CSSProperties & {
  '--badge-text-base'?: string
  '--badge-text-highlight'?: string
}
type BadgeNameBadge = Pick<UserDisplayNameBadge, 'name' | 'effectType'> & Partial<Pick<UserDisplayNameBadge, 'nicknameEffect' | 'nicknameColor' | 'nicknameGradientStart' | 'nicknameGradientEnd'>>

export function badgeEffectClass(effectType: EquippedBadgeView['effectType']) {
  if (effectType === 'SHINE') return 'badge-effect-shine'
  if (effectType === 'GLOW') return 'badge-effect-glow'
  if (effectType === 'SPARKLE') return 'badge-effect-sparkle'
  return ''
}

function badgeNameEffectClass(effectType: EquippedBadgeView['effectType']) {
  if (effectType === 'SHINE') return 'badge-name-shine'
  if (effectType === 'GLOW') return 'badge-name-glow'
  if (effectType === 'SPARKLE') return 'badge-name-sparkle'
  return ''
}

export function badgeTextEffectClass(effectType: EquippedBadgeView['effectType']) {
  if (effectType === 'SHINE') return 'badge-text-shine'
  if (effectType === 'GLOW') return 'badge-text-glow'
  return ''
}

export function badgeNicknameStyle(badge?: UserDisplayNameBadge | null): BadgeNicknameStyle {
  if (!isBadgeNicknameShineEnabled(badge)) return {}
  return { '--badge-shine-color': getBadgeNicknameShineColor(badge) }
}

export function badgeTextStyle(badge?: BadgeNameBadge | null): BadgeTextStyle {
  if (!badge) return {}
  if (badge.nicknameEffect === 'COLOR') {
    return {
      '--badge-text-base': normalizeBadgeColor(badge.nicknameColor) || BADGE_TEXT_FALLBACK,
      '--badge-text-highlight': BADGE_TEXT_HIGHLIGHT,
    }
  }
  if (badge.nicknameEffect === 'GOLD') {
    return {
      '--badge-text-base': GOLD_START,
      '--badge-text-highlight': GOLD_MID,
    }
  }
  if (badge.nicknameEffect === 'GRADIENT') {
    return {
      '--badge-text-base': normalizeBadgeColor(badge.nicknameGradientStart) || BADGE_TEXT_FALLBACK,
      '--badge-text-highlight': BADGE_TEXT_HIGHLIGHT,
    }
  }
  if (badge.nicknameEffect === 'GLOW') {
    return {
      '--badge-text-base': normalizeBadgeColor(badge.nicknameColor) || BADGE_TEXT_FALLBACK,
      '--badge-text-highlight': BADGE_TEXT_HIGHLIGHT,
    }
  }
  if (badge.effectType !== 'NONE') {
    return {
      '--badge-text-base': BADGE_TEXT_FALLBACK,
      '--badge-text-highlight': BADGE_TEXT_HIGHLIGHT,
    }
  }
  return {}
}

export function BadgeName({ badge, className = '', suspendMotion = false }: { badge: BadgeNameBadge; className?: string; suspendMotion?: boolean }) {
  const effectClass = badgeNameEffectClass(badge.effectType)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element=ref.current
    if (!effectClass || !element) return
    if (suspendMotion) { element.dataset.badgeMotion='pause'; return }
    return observeBadgeMotion(element)
  }, [effectClass, suspendMotion])
  return (
    <span ref={ref} data-badge-motion={effectClass ? 'pause' : undefined} className={`badge-name-display ${effectClass} ${className}`.trim()} style={badgeTextStyle(badge)}>
      {badge.name}
    </span>
  )
}

let badgeMotionObserver: IntersectionObserver | undefined
const observedBadges = new Map<HTMLElement, boolean>()

function applyBadgeMotion(element: HTMLElement, inViewport: boolean) {
  element.dataset.badgeMotion = inViewport && !document.hidden ? 'play' : 'pause'
}

function refreshBadgeMotionForTab() {
  for (const [element, inViewport] of observedBadges) applyBadgeMotion(element, inViewport)
}

function observeBadgeMotion(element: HTMLSpanElement) {
  if (!observedBadges.size) document.addEventListener('visibilitychange', refreshBadgeMotionForTab)
  const supportsObserver = typeof IntersectionObserver !== 'undefined'
  observedBadges.set(element, !supportsObserver)
  applyBadgeMotion(element, !supportsObserver)
  if (supportsObserver) {
    badgeMotionObserver ??= new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        const node = target as HTMLElement
        if (!observedBadges.has(node)) continue
        observedBadges.set(node, isIntersecting)
        applyBadgeMotion(node, isIntersecting)
      }
    })
    badgeMotionObserver.observe(element)
  }
  return () => {
    badgeMotionObserver?.unobserve(element)
    observedBadges.delete(element)
    if (!observedBadges.size) {
      badgeMotionObserver?.disconnect()
      badgeMotionObserver = undefined
      document.removeEventListener('visibilitychange', refreshBadgeMotionForTab)
    }
  }
}
export function BadgeImage({ badge, size = 'inline', className = '', grayscale = false }: { badge: Pick<UserDisplayNameBadge, 'name' | 'imageUrl' | 'effectType'> & { isGrayed?: boolean }; size?: 'inline' | 'wall' | 'detail'; className?: string; grayscale?: boolean }) {
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const visual = useRef<HTMLSpanElement>(null)
  useEffect(() => setFailedSource(null), [badge.imageUrl])
  const sizeClass = size === 'detail' ? 'badge-image-detail' : size === 'wall' ? 'badge-image-wall' : 'badge-image-inline'
  const showGrayscale = grayscale || badge.isGrayed === true
  const hasImage = Boolean(badge.imageUrl && failedSource !== badge.imageUrl)
  const animated = hasImage && !showGrayscale && badge.effectType !== 'NONE'
  useEffect(() => {
    if (animated && visual.current) return observeBadgeMotion(visual.current)
  }, [animated])
  if (!hasImage) return <span className={`user-badge-placeholder ${sizeClass} ${showGrayscale ? 'badge-visual-grayscale' : ''} ${className}`} aria-label={badge.name}>?</span>
  const effectClass = badgeEffectClass(badge.effectType)
  return (
    <span ref={visual} data-badge-motion="pause" className={`badge-visual ${sizeClass} ${effectClass} ${showGrayscale ? 'badge-visual-grayscale' : ''} ${className}`.trim()}>
      {!showGrayscale && (badge.effectType === 'SHINE' || badge.effectType === 'GLOW') ? (
        // The exterior halo takes only the artwork alpha, outside the interior scan.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={badge.imageUrl || ''} alt="" aria-hidden="true" loading="lazy" className="badge-exterior-halo" />
      ) : null}
      {!showGrayscale && badge.effectType === 'SPARKLE' ? <span className="badge-visual-sparkles" aria-hidden="true"><i /><i /><i /><i /></span> : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={badge.imageUrl || ''} alt={badge.name} onError={() => { if (process.env.NODE_ENV === 'development') console.warn('[badge-image] failed to load', badge.imageUrl); setFailedSource(badge.imageUrl) }} className="user-badge-image" loading="lazy" />
      {!showGrayscale && badge.effectType === 'SHINE' ? (
        <span className="badge-shimmer-clip" aria-hidden="true">
          {/* The duplicate keeps the source PNG/WebP alpha; the scan can never paint the wrapper rectangle. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={badge.imageUrl || ''} alt="" className="badge-shimmer-layer" loading="lazy" />
        </span>
      ) : null}
    </span>
  )
}

function StaticBadgeThumbnail({ badge }: { badge: UserDisplayNameBadge }) {
  const source = useAccountMediaURL(getBadgeStaticUrl(badge.imageUrl))
  return <StaticBadgeArtwork key={source ?? ''} source={source} name={badge.name} />
}

function StaticBadgeArtwork({ source, name }: { source: string | null; name: string }) {
  const [failed, setFailed] = useState(false)
  const [recovered, setRecovered] = useState<string | null>(null)
  const [invalidRecovery, setInvalidRecovery] = useState(false)
  useEffect(() => {
    if (!source || !failed) return
    let objectUrl: string | null = null
    const cancel = recoverStaticBadge(source, image => {
      if (!image || document.documentElement.dataset.ecfcAccountRetired === '1') return
      objectUrl = URL.createObjectURL(image)
      setRecovered(objectUrl)
    })
    const retire = () => {
      cancel()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      setRecovered(null)
    }
    window.addEventListener('ecfc:account-view-invalidated', retire)
    return () => {
      window.removeEventListener('ecfc:account-view-invalidated', retire)
      cancel()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [source, failed])
  const imageSource = failed ? (invalidRecovery ? null : recovered) : source
  if (!imageSource) {
    return <span className="user-badge-placeholder badge-image-inline" aria-label={name}>?</span>
  }
  return (
    <span className="badge-visual badge-image-inline">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageSource} alt={name} onError={() => {
        if (failed) {
          if (recovered) URL.revokeObjectURL(recovered)
          setInvalidRecovery(true)
        } else setFailed(true)
      }} className="user-badge-image" loading="lazy" referrerPolicy="no-referrer" />
    </span>
  )
}

function BadgeDetail({ badge, onClose, inProfileCard }: { badge: UserDisplayNameBadge; onClose: () => void; inProfileCard?: boolean }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const latestClose = useRef(onClose)
  latestClose.current = onClose
  useEffect(() => {
    if (!inProfileCard) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButton.current?.focus()
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      latestClose.current()
    }
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('keydown', escape, true)
      trigger?.focus({ preventScroll: true })
    }
  }, [inProfileCard])
  const content = (
    <div className="badge-detail-backdrop" data-profile-preview-badge={inProfileCard || undefined} role="presentation" onMouseDown={(event) => { event.stopPropagation(); onClose() }} onClick={(event) => event.stopPropagation()}>
      <section className="badge-detail-dialog" role="dialog" aria-modal="true" aria-label={`${badge.name}勋章详情`} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
        <button ref={closeButton} type="button" className="badge-detail-close" onClick={onClose} aria-label="关闭勋章详情">×</button>
        <BadgeImage badge={badge} size="detail" />
        <h3><BadgeName badge={badge} /></h3>
        {badge.rarity ? <p className="badge-detail-rarity">{badge.rarity}</p> : null}
        {badge.description ? <p className="badge-detail-description">{badge.description}</p> : null}
        {badge.acquisitionDescription ? <p className="badge-detail-acquisition">获取方式：{badge.acquisitionDescription}</p> : null}
        {badge.obtainedAt ? <p className="badge-detail-obtained">获得于 {new Date(badge.obtainedAt).toLocaleDateString('zh-CN')}</p> : null}
      </section>
    </div>
  )

  return typeof document === 'undefined' ? null : createPortal(content, document.body)
}

export function UserDisplayName({ name, uid, href, postProfileCard, badge, badges, showBadge = true, showBadgeName = false, badgeInteraction = 'interactive', badgePresentation, compact = false, showBadgeIcon = true, showName = true, badgeTail, profileBadgeDetails, maxDisplay, className = '', nameClassName = '' }: UserDisplayNameProps) {
  const [detailBadge, setDetailBadge] = useState<UserDisplayNameBadge | null>(null)
  const initialBadges = Array.isArray(badges) ? badges : badge ? [badge] : []
  const [liveBadges, setLiveBadges] = useState<UserDisplayNameBadge[]>(initialBadges)
  useEffect(() => setLiveBadges(Array.isArray(badges) ? badges : badge ? [badge] : []), [badge, badges])
  useEffect(() => {
    const updateBadge = (event: Event) => {
      const detail = (event as CustomEvent<{ uid?: number; equippedBadge?: UserDisplayNameBadge | null; equippedBadges?: UserDisplayNameBadge[] | null; publicEquippedBadges?: UserDisplayNameBadge[] | null }>).detail

      if (!detail || uid === undefined || detail.uid !== uid) return
      if (Array.isArray(detail.publicEquippedBadges)) setLiveBadges(detail.publicEquippedBadges)
      else if (detail.publicEquippedBadges === null) return
      else if (Array.isArray(detail.equippedBadges)) setLiveBadges(detail.equippedBadges)
      else if ('equippedBadge' in detail) setLiveBadges(detail.equippedBadge ? [detail.equippedBadge] : [])
    }
    window.addEventListener('eason-badge-updated', updateBadge)
    return () => window.removeEventListener('eason-badge-updated', updateBadge)
  }, [uid])
  const orderedBadges = liveBadges
    .map((item, index) => ({ item, index }))
    .sort((left, right) => (left.item.position ?? left.index) - (right.item.position ?? right.index) || left.index - right.index)
    .map(({ item }) => item)
  const useSummary = badgePresentation === 'summary'
  const displayBadges = showBadge && useSummary
    ? orderedBadges.slice(0, 1)
    : showBadge
    ? Number.isFinite(maxDisplay)
      ? orderedBadges.slice(0, Math.max(0, Math.floor(maxDisplay as number)))
      : orderedBadges
    : []
  const nicknameBadge = displayBadges.find((item) => isBadgeNicknameShineEnabled(item) || Boolean(normalizeBadgeColor(item.nicknameColor))) || displayBadges[0]
  const isStaticBadge = useSummary || badgeInteraction === 'static'
  const displayBadgeName = showBadgeName && !compact && displayBadges.length === 1
  const stackedBadge = Boolean(displayBadgeName && showBadgeIcon)
  const style = useMemo(() => badgeNicknameStyle(nicknameBadge), [nicknameBadge])
  const nicknameShineEnabled = !useSummary && isBadgeNicknameShineEnabled(nicknameBadge)
  const badgeClick = (displayBadge: UserDisplayNameBadge, event: MouseEvent<HTMLSpanElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setDetailBadge(displayBadge)
  }
  const badgeKeyDown = (displayBadge: UserDisplayNameBadge, event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    event.stopPropagation()
    setDetailBadge(displayBadge)
  }
  const badgeInner = (displayBadge: UserDisplayNameBadge) => (
    <>
      <BadgeImage badge={displayBadge} />
      {displayBadgeName ? <span className="user-display-badge-name"><BadgeName badge={displayBadge} /></span> : null}
      <span className="user-display-badge-tooltip" role="tooltip">
        <BadgeImage badge={displayBadge} size="wall" />
        <span>
          <strong><BadgeName badge={displayBadge} /></strong>
          {displayBadge.obtainedAt ? <small>获得于 {new Date(displayBadge.obtainedAt).toLocaleDateString('zh-CN')}</small> : null}
        </span>
      </span>
    </>
  )

  const nickname = nicknameShineEnabled ? (
    <span className={`user-display-name-text user-display-name-shine ${nameClassName}`.trim()} style={style}>
      <span className="user-display-name-base">{name}</span>
      <span className="user-display-name-highlight" aria-hidden="true">{name}</span>
    </span>
  ) : (
    <span className={`user-display-name-text ${nameClassName}`.trim()}>{name}</span>
  )

  const actionableNickname = validPostProfileIdentity(postProfileCard) ? <button type="button" className="ecfc-post-profile-name-trigger" aria-label={`查看 ${name} 的资料卡`} onClick={event=>{event.stopPropagation();showPostProfileCard(postProfileCard,event.currentTarget)}}>{nickname}</button> : nickname
  const content = (
    <span className={`user-display-name ${compact ? 'user-display-name-compact' : ''} ${stackedBadge ? 'user-display-name-stacked' : ''} ${className}`}>
      {showName ? (stackedBadge ? <span className="user-display-name-nickname-row">{actionableNickname}</span> : actionableNickname) : null}
      {(displayBadges.length > 0 || badgeTail) && showBadgeIcon ? (
        <span className={`user-display-badge-list ${stackedBadge ? 'user-display-badge-row' : ''}`}>
          {displayBadges.map((displayBadge) => useSummary ? (
            <span key={displayBadge.id} className="user-display-badge user-display-badge-static" title={displayBadge.name}>
              <StaticBadgeThumbnail badge={displayBadge} />
            </span>
          ) : isStaticBadge ? (
            <span key={displayBadge.id} className="user-display-badge user-display-badge-static" title={displayBadge.name} aria-label={displayBadge.name}>{badgeInner(displayBadge)}</span>
          ) : (
            <span
              key={displayBadge.id}
              className="user-display-badge user-display-badge-interactive"
              role="button"
              tabIndex={0}
              title={`${displayBadge.name} · 点击查看详情`}
              aria-label={`${displayBadge.name}，点击查看详情`}
              onClick={(event) => badgeClick(displayBadge, event)}
              onKeyDown={(event) => badgeKeyDown(displayBadge, event)}
            >
              {badgeInner(displayBadge)}
            </span>
          ))}
          {badgeTail}
        </span>
      ) : null}
    </span>
  )

  return (
    <>
      {href && !validPostProfileIdentity(postProfileCard) ? <Link href={href} className={`user-display-name-link ${stackedBadge ? 'user-display-name-link-stacked' : ''}`}>{content}</Link> : content}
      {!isStaticBadge && detailBadge ? <BadgeDetail badge={detailBadge} inProfileCard={profileBadgeDetails} onClose={() => setDetailBadge(null)} /> : null}
    </>
  )
}
