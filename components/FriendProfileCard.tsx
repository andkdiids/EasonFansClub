'use client'

import Link from 'next/link'
import { createPortal } from 'react-dom'
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { SafeAvatar } from '@/components/SafeAvatar'
import { FriendRequestDecision } from '@/components/FriendRequestActions'
import { observeQuickRelationship, requestQuickRelationship, type QuickRelation } from '@/lib/quick-relationship'
import type { FriendDockUser } from '@/lib/friend-types'
import type { RelationshipStatus } from '@/lib/friend-types'
import { profileImageUrl } from '@/lib/images'
import { formatUid } from '@/lib/uid'
import { UserDisplayName } from '@/components/UserDisplayName'
import { getFriendDisplayName } from '@/lib/friend-display-name'
import { getGenderDisplay } from '@/lib/gender'

const FRIEND_PROFILE_HISTORY_KEY = '__easonFriendProfileCard'
const FRIEND_REQUEST_REASON_OPEN_KEY = '__easonFriendRequestReasonDialogOpen'

export function FriendProfileCard({
  friend,
  viewerId,
  onClose,
  onMessage,
  onNavigate,
  showMessage = true,
  unavailableMessage,
  loading = false,
  error,
  onRetry,
  onRelationshipChange,
  fromActivityDock = false,
  manageHistory = true,
}: Readonly<{
  friend: FriendDockUser
  viewerId: string
  onClose: () => void
  onMessage?: () => void
  onNavigate: (event:ReactMouseEvent<HTMLAnchorElement>) => void
  showMessage?: boolean
  unavailableMessage?: string
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  onRelationshipChange?: (status: RelationshipStatus, relation?: QuickRelation) => void
  fromActivityDock?: boolean
  manageHistory?: boolean
}>) {
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const previousHistoryStateRef = useRef<unknown>(null)
  onCloseRef.current = onClose
  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousState = window.history.state
    previousHistoryStateRef.current = previousState
    if (manageHistory) window.history.pushState({
      ...(previousState && typeof previousState === 'object' ? previousState : {}),
      [FRIEND_PROFILE_HISTORY_KEY]: true,
    }, '')
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus())
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('[data-profile-preview-badge]')) return
      if (event.key === 'Tab') {
        const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],[tabindex="0"]') ?? [])].filter(item => item.getClientRects().length)
        const first = items[0]
        const last = items.at(-1)
        if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        }
        return
      }
      if (event.key !== 'Escape') return
      if ((window as Window & { [FRIEND_REQUEST_REASON_OPEN_KEY]?: boolean })[FRIEND_REQUEST_REASON_OPEN_KEY]) return
      onCloseRef.current()
    }
    const handlePopState = () => {
      if ((window as Window & { [FRIEND_REQUEST_REASON_OPEN_KEY]?: boolean })[FRIEND_REQUEST_REASON_OPEN_KEY]) return
      onCloseRef.current()
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('popstate', handlePopState)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('popstate', handlePopState)
      if (manageHistory && window.history.state?.[FRIEND_PROFILE_HISTORY_KEY]) {
        window.history.replaceState(previousHistoryStateRef.current, '')
      }
      restoreFocusRef.current?.focus?.()
      restoreFocusRef.current = null
    }
  }, [friend.id, manageHistory])

  const status = friend.id === viewerId ? 'SELF' : friend.relationshipStatus || 'FRIEND'
  const initialRelation = friend.quickRelation ?? (status === 'FRIEND' ? 'MUTUAL' : status === 'FOLLOWED' ? 'FOLLOWING' : 'NONE')
  const [changedRelation, setChangedRelation] = useState<QuickRelation | null>(null)
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [actionError, setActionError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const relation = changedRelation ?? initialRelation
  const name = getFriendDisplayName({ nickname: friend.nickname, friendRemark: friend.friendRemark, isFriendContext: relation === 'MUTUAL' && status !== 'BLOCKED' })
  const avatar = profileImageUrl(friend.profile?.avatarUrl || friend.avatarUrl)
  const bio = (friend.profile?.bio ?? friend.bio)?.trim()
  const personal = [getGenderDisplay(friend), friend.ipRegion ? 'IP 属地：' + friend.ipRegion : null].filter(Boolean).join(' · ')
  const available = !loading && !error && !unavailableMessage && status !== 'BLOCKED'
  const badges = friend.equippedBadges ?? (friend.equippedBadge ? [friend.equippedBadge] : [])
  const badgeCount = badges.length
  const badgeOverflow = badgeCount > 10
  const badgeLimit = !expanded && badgeOverflow ? 9 : undefined

  useEffect(() => observeQuickRelationship(viewerId, friend.id, setChangedRelation), [viewerId, friend.id])

  async function changeFollow(nextFollow: boolean) {
    if (pending || status === 'SELF' || !available) return
    setPending(true)
    setActionError('')
    try {
      const next = await requestQuickRelationship(viewerId, friend.id, nextFollow, relation)
      if (next) {
        setChangedRelation(next)
        onRelationshipChange?.(next === 'MUTUAL' ? 'FRIEND' : next === 'FOLLOWING' ? 'FOLLOWED' : 'NONE', next)
        setConfirm(false)
      }
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '操作失败，请稍后重试。')
    } finally {
      setPending(false)
    }
  }

  const legacyRequest = !changedRelation && relation === 'NONE' && status === 'INCOMING_PENDING' && friend.requestId
  const labels = { NONE: '+ 关注', FOLLOW_BACK: '回关', FOLLOWING: '已关注', MUTUAL: '发私信' } as const

  const content = (
    <div
      className="friend-profile-card-layer"
      data-dock-scroll-overlay={fromActivityDock || undefined}
      role="presentation"
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        className="friend-profile-card"
        role="dialog"
        aria-modal="true"
        data-freeze-background-document
        aria-labelledby="friend-profile-card-name"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button ref={closeButtonRef} type="button" className="friend-profile-card-close" onClick={onClose} aria-label="关闭好友资料卡">×</button>
        <div className="friend-profile-card-scroll">
          <div className="friend-profile-card-avatar">
            <SafeAvatar src={avatar} name={name} uid={friend.uid} className="h-full w-full rounded-full" frameOutset={14} />
          </div>
          <h2 id="friend-profile-card-name"><UserDisplayName name={name} uid={friend.uid} badges={available ? badges : []} showBadgeIcon={false} /></h2>
          <p className="friend-profile-card-meta">UID {formatUid(friend.uid)} · {friend.levelName || '初入E院'}</p>
          {loading ? <p className="friend-profile-card-state" role="status">加载用户资料…</p> : error ? <>
            <p className="friend-profile-card-state is-error" role="alert">{error}</p>
            {onRetry ? <button type="button" className="friend-profile-card-retry" onClick={onRetry}>重试</button> : null}
          </> : unavailableMessage ? <p className="friend-profile-card-bio">{unavailableMessage}</p> : available ? <>
            {badgeCount > 0 ? <div id="friend-profile-card-medals" className="friend-profile-card-medals" aria-label="佩戴的勋章">
              <UserDisplayName name={name} uid={friend.uid} badges={badges} showName={false} profileBadgeDetails
                maxDisplay={badgeLimit}
                badgeTail={badgeOverflow ? <button type="button" className="friend-profile-card-medals-more" aria-expanded={expanded}
                  aria-label={expanded ? '收起勋章' : '展开其余 ' + (badgeCount - 9) + ' 枚勋章'}
                  onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '+' + (badgeCount - 9)}</button> : null} />
            </div> : null}
            {personal ? <p className="friend-profile-card-personal">{personal}</p> : null}
            {bio ? <p className="friend-profile-card-bio">{bio}</p> : null}
          </> : null}
        </div>
        {!loading && !error && !unavailableMessage ? <footer className="friend-profile-card-footer">
          {actionError ? <p className="friend-profile-card-request-error" role="alert">{actionError}</p> : null}
          {confirm ? <>
            <p className="friend-profile-card-confirm">确定取消关注「{name}」吗？</p>
            <div className="friend-profile-card-actions">
              <button type="button" className="friend-profile-card-action friend-profile-card-action-secondary" disabled={pending} onClick={() => { setConfirm(false); setActionError('') }}>取消</button>
              <button type="button" className="friend-profile-card-action friend-profile-card-action-primary" aria-busy={pending} disabled={pending} onClick={() => void changeFollow(false)}>取消关注</button>
            </div>
          </> : <div className={`friend-profile-card-actions${legacyRequest ? ' is-three-actions' : ''}`}>
            {legacyRequest && friend.requestId ? <FriendRequestDecision requestId={friend.requestId} layout="inline" onCompleted={(action) => {
              onRelationshipChange?.(action === 'accept' ? 'FRIEND' : 'NONE')
            }} /> : available && status !== 'SELF' && (relation !== 'MUTUAL' || (showMessage && onMessage)) ?
              <button type="button" className="friend-profile-card-action friend-profile-card-action-primary" disabled={pending} aria-busy={pending}
                onClick={() => {
                  if (relation === 'MUTUAL') onMessage?.()
                  else if (relation === 'FOLLOWING') { setActionError(''); setConfirm(true) }
                  else void changeFollow(true)
                }}>{labels[relation]}</button> : null}
            <Link className="friend-profile-card-action friend-profile-card-action-secondary" href={`/user/${formatUid(friend.uid)}`} onClick={onNavigate}>查看主页</Link>
          </div>}
        </footer> : null}
      </section>
    </div>
  )

  return typeof document === 'undefined' ? null : createPortal(content, document.body)
}
