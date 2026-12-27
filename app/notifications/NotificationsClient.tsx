'use client'

import { readRewardNoticeLink } from '@/lib/reward-notice-link'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { notificationNavigationMemory as listMemory, notificationReadMemory } from '@/lib/notification-navigation-memory'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { SystemNotificationDialog } from '@/components/SystemNotificationDialog'
import { getReplyErrorMessage } from '@/lib/reply-errors'
import { NotificationReplyComposer, type NotificationReplyPayload } from '@/components/NotificationReplyComposer'
import { FriendProfileCard } from '@/components/FriendProfileCard'
import { SafeAvatar } from '@/components/SafeAvatar'
import { Pagination } from '@/components/ui/Pagination'
import { useNotificationSummary } from '@/components/NotificationProvider'
import { getNotificationTarget } from '@/lib/notification-target'
import { isReplyLikeSupported, normalizeReplyLikeResponse, resolveReplyLikeEndpoint } from '@/lib/reply-like'
import { ImageViewer } from '@/components/ImageViewer'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { parseNotificationCategory, type NotificationCategory } from '@/lib/notification-categories'
import type { UnifiedNotification, UnreadSummary } from '@/lib/notifications'
import { shouldRefreshNotificationList } from '@/lib/notification-refresh-policy'
import { safeInternalPathOrNull } from '@/lib/url-safety'
import { ANONYMOUS_LETTER_ENTRY_LABEL, CAPTURE_LETTER_ENTRY_LABEL, CAPTURE_RESULT_ENTRY_LABEL, isShunCaptureKind, isShunLetterNotification, SHUN_INVESTIGATE_ENTRY_LABEL, captureLetterHref, captureResultHref, shunInvestigationHref, shunLetterHref, shunRoundNotification } from '@/lib/shun-letter-notification'
import type { FriendDockUser } from '@/lib/friend-types'
import { getFriendDisplayName, normalizeFriendRemark } from '@/lib/friend-display-name'
import { deriveFriendDockUnread } from '@/lib/friend-dock-unread'
import { REPLY_MAX_LENGTH } from '@/lib/reply-length'

// 系统类通知（使用网站 Logo 头像，而非用户头像或默认黑色方块）
const SYSTEM_LIKE_TYPES = new Set(['SYSTEM', 'ADMIN', 'BADGE', 'BIRTHDAY_GREETING'])

function isSystemLikeNotification(item: UnifiedNotification) {
  // 系统通知来源、无操作人，或显式的系统类型（含生日纪念）均视为系统类
  return item.source === 'system' || item.actorUid === null || SYSTEM_LIKE_TYPES.has(item.type)
}

function isSystemNotification(item: UnifiedNotification) {
  // UnifiedNotification 用 source 标记 SystemNotification，用 type 标记个人系统通知。
  // 顺大师匿名信也使用 SYSTEM 类型，但它有独立入口，必须先排除，否则会被通用弹窗接管。
  if (isShunLetterNotification(item)) return false
  return item.source === 'system' || item.type === 'SYSTEM'
}

function isBirthdayNotification(item: UnifiedNotification) {
  return item.type === 'BIRTHDAY_GREETING' || (item.type === 'ACTIVITY' && item.link?.startsWith('/user/') === true)
}

/**
 * 按通知类型提供「智能入口」：不同通知给出不同快捷入口与文案，而不是都进同一页面
 * （账号安全→去设置、资料→编辑资料、审核→查看帖子、互动→查看互动 等）。
 * - 返回 { label, href } 时渲染为跳转链接；
 * - 返回 { label, action: 'dock' } 时渲染为打开好友/私信 Dock 的按钮；
 * - 返回 null 时该通知不展示智能入口（如无任何跳转目标的系统公告，仅可标记已读 / 清除）。
 */
function isPostReviewAggregate(item: UnifiedNotification) {
  return item.source === 'personal' && item.type === 'REVIEW' && (item.postReviewAggregate === true || item.key === 'post-review-aggregate:v2')
}

function getSmartEntry(item: UnifiedNotification): { label: string; href?: string; action?: 'dock' } | null {
  if (isPostReviewAggregate(item)) return { label: '前往审核', href: '/admin/review?type=post' }
  if (item.source === 'personal' && readRewardNoticeLink(item.link)) return {label:'查看挂号费记录',href:item.link!}
  if (item.key?.startsWith('post-publication-failure:')) {
    const prefix = '/admin/posts/publication-events?postId='
    if (item.link?.startsWith(prefix)) return { label: '查看详情', href: item.link }
    const legacyPostId = /^帖子 ([a-zA-Z0-9_-]{1,100}) 的公开副作用/.exec(item.content ?? '')?.[1]
    if (legacyPostId) return { label: '查看详情', href: prefix + encodeURIComponent(legacyPostId) }
  }
  // 匿名信优先：即便它使用 SYSTEM 类型，也要给出「打开神秘来信」而不是通用系统详情。
  const letterHref = shunLetterHref(item)
  if (letterHref) return { label: ANONYMOUS_LETTER_ENTRY_LABEL, href: letterHref }
  // V5 抓捕通知：若抓捕者留了话，直接给「查看留言」；否则给「查看调查结果」。
  const captureHref = captureLetterHref(item)
  if (captureHref) return { label: CAPTURE_LETTER_ENTRY_LABEL, href: captureHref }
  // 普通被顺通知必须能直接回到对应记录，不能只落到顺大师首页。
  const shunRound = shunRoundNotification(item)
  if (shunRound) return {
    label: isShunCaptureKind(shunRound.kind) ? CAPTURE_RESULT_ENTRY_LABEL : SHUN_INVESTIGATE_ENTRY_LABEL,
    href: shunInvestigationHref(item) ?? undefined,
  }
  if (item.category === 'review') {
    const target = getNotificationTarget(item)
    return target ? { label: '查看审核', href: target } : null
  }
  if (item.category === 'feedback') {
    const target = getNotificationTarget(item)
    return target ? { label: '查看反馈', href: target } : null
  }
  if (isSystemNotification(item)) return null

  const target = getNotificationTarget(item)
  if (target && target !== item.link) item = { ...item, link: target }
  switch (item.type) {
    case 'LIKE':
      return target ? { label: '查看点赞', href: target } : null
    case 'PROFILE_BACKGROUND_LIKE':
      return { label: '查看主页获赞', href: item.link || '/profile?backgroundLikes=1' }
    case 'REPLY':
      // The notification card already opens the exact reply and marks it read.
      return null
    case 'FRIEND_REQUEST':
    case 'FOLLOW':
      // 双向关注 V2：好友中心改为关注/粉丝/好友列表；旧申请通知保留历史展示。
      return { label: '去关注与好友', href: '/friends#relations' }
    case 'ACTIVITY':
      if (item.key?.startsWith('global-points-grant:')) return { label: '查看挂号费', href: item.link || '/profile' }
      if (item.key?.startsWith('user-reward:')) return { label: '查看成长', href: item.link || '/profile' }
      if (item.link?.startsWith('/user/')) return { label: '去好友主页', href: item.link }
      return item.link?.startsWith('/games/guess-song/duel')
        ? { label: '接受对决邀请', href: item.link }
        : target ? { label: '查看活动', href: target } : null
    case 'MESSAGE':
      return { label: '打开私信', action: 'dock' }
    case 'ADMIN':
      return target
        ? { label: target.startsWith('/profile/stickers') ? '修改表情包' : '查看详情', href: target }
        : null
    case 'REVIEW':
      return target ? { label: '查看审核', href: target } : null
    case 'FEEDBACK':
      return target ? { label: '查看反馈', href: target } : null
    case 'BADGE':
      return target ? { label: '查看徽章', href: target } : { label: '查看徽章', href: '/profile' }
    case 'BIRTHDAY_GREETING':
      return item.link?.startsWith('/user/')
        ? { label: '去好友主页', href: item.link }
        : { label: '查看生日卡片', href: '/birthday-card' }
    case 'ANNOUNCEMENT':
    case 'MAINTENANCE':
    case 'SECURITY':
      return target ? { label: '前往详情', href: target } : null
    default:
      return target ? { label: '查看详情', href: target } : null
  }
}

const categoryLabels: Record<NotificationCategory, string> = {
  all: '全部',
  reply: '回复',
  like: '点赞',
  application: '申请',
  feedback: '反馈',
  system: '医务部',
  review: '审核',
}

const typeIcon: Record<string, string> = {
  reply: '↩',
  like: '♥',
  application: '+',
  feedback: '!',
  system: 'i',
  review: '✓',
}

const notificationTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

function formatTime(value: Date | string) {
  return notificationTimeFormatter.format(value instanceof Date ? value : new Date(value))
}

// 通知来源标签：基于真实 replyTarget.kind（由 lib/notifications 根据通知数据推导），
// 不依赖文案猜测。需求要求展示的范围为「帖子回复 / 评论回复 / 留言墙」，
// 反馈回复不在范围内，按"不影响其他通知类型"处理为不展示来源标签。
const REPLY_SOURCE_LABELS: Partial<Record<NonNullable<UnifiedNotification['replySourceKind']>, string>> = {
  post: '帖子回复',
  'daily-message': '评论回复',
  'profile-wall': '留言墙',
}

function getReplySourceLabel(kind: UnifiedNotification['replySourceKind']): string | null {
  if (!kind) return null
  return REPLY_SOURCE_LABELS[kind] ?? null
}

function replaceNotificationActorPrefix(value: string | null, previousName: string | null, nextName: string) {
  if (!value || !previousName || previousName === nextName || !value.startsWith(previousName)) return value
  return `${nextName}${value.slice(previousName.length)}`
}

function getNotificationActorCardFriend(item: UnifiedNotification): FriendDockUser | null {
  if (item.actorProfile) return item.actorProfile
  if (item.actorUid === null) return null
  // Keep a safe placeholder for deleted/disabled actors and for a rare
  // hydration miss.  The latter can be replaced by the authenticated friend
  // search request while the shared card remains open.
  const createdAt = item.createdAt instanceof Date ? item.createdAt.toISOString() : new Date(item.createdAt).toISOString()
  return {
    id: `notification-actor:${item.actorUid}`,
    uid: item.actorUid,
    nickname: item.actorName || 'E院用户',
    displayName: item.actorName || 'E院用户',
    friendRemark: null,
    avatarUrl: item.actorAvatarUrl,
    bio: null,
    isOnline: false,
    lastActiveAt: null,
    createdAt,
    level: 1,
    levelName: '初入E院',
    equippedBadges: item.actorBadges || [],
    equippedBadge: item.actorBadge,
    profile: null,
    relationshipStatus: 'NONE',
  }
}

type NotificationReadResponse = {
  ok?: boolean
  readAt?: string | null
  notification?: {
    id: string
    source: UnifiedNotification['source']
    isRead: boolean
    readAt: string | null
  }
}

type SelectedActor = {
  key: string
  item: UnifiedNotification
  friend: FriendDockUser
  unavailable: boolean
  loading: boolean
  error: string | null
}

// 通过 NotificationProvider 即时递减共享未读数，随后用服务端汇总校正为权威值。
const NOTIFICATION_LIST_PAGE_SIZE = 20
const OPTIMISTIC_READ_STORAGE_KEY = 'notifications:read-revision'
const DISMISSED_SYSTEM_STORAGE_KEY = 'notifications:dismissed-system'

type NotificationPagination = {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

function notificationKey(item: Pick<UnifiedNotification, 'id' | 'source'>) {
  return `${item.source}:${item.id}`
}

function notificationStorageKey(prefix: string, viewerId: string) {
  return prefix + ':v2:' + encodeURIComponent(viewerId)
}

function notificationReadKey(item: Pick<UnifiedNotification, 'id' | 'source' | 'createdAt'>) {
  return notificationKey(item) + ':' + new Date(item.createdAt).getTime()
}

function persistOptimisticRead(viewerId: string, key: string, readAt: Date) {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId)) || '{}') as Record<string, string>
    stored[key] = readAt.toISOString()
    window.sessionStorage.setItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId), JSON.stringify(stored))
  } catch {
    // sessionStorage is only a return-state enhancement; server persistence is authoritative.
  }
}

function removePersistedOptimisticRead(viewerId: string, key: string) {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId)) || '{}') as Record<string, string>
    delete stored[key]
    if (Object.keys(stored).length) window.sessionStorage.setItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId), JSON.stringify(stored))
    else window.sessionStorage.removeItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId))
  } catch {
    // Ignore malformed or unavailable session storage.
  }
}

function readDismissedSystemIds(viewerId: string) {
  try {
    const value = JSON.parse(window.localStorage.getItem(notificationStorageKey(DISMISSED_SYSTEM_STORAGE_KEY, viewerId)) || '[]')
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set<string>()
  }
}

function rememberDismissedSystemIds(viewerId: string, ids: string[]) {
  if (!ids.length) return
  const dismissed = readDismissedSystemIds(viewerId)
  ids.forEach((id) => dismissed.add(id))
  try {
    window.localStorage.setItem(notificationStorageKey(DISMISSED_SYSTEM_STORAGE_KEY, viewerId), JSON.stringify(Array.from(dismissed).slice(-1000)))
  } catch {
    // Local dismissal only prevents a global system row from reappearing in this browser.
  }
}

function filterDismissedSystemNotifications(viewerId: string, items: UnifiedNotification[]) {
  const dismissed = readDismissedSystemIds(viewerId)
  return items.filter((item) => item.source !== 'system' || !dismissed.has(item.id) || !isNotificationRead(item))
}

function isNotificationRead(item: UnifiedNotification) {
  // readAt is the server-authoritative state for both personal and system
  // notifications. `isRead` is retained only for compatibility with older
  // payloads and must not make a null-readAt row look read.
  return item.readAt !== null
}

function mergeUnreadSummary(base: UnreadSummary, items: UnifiedNotification[], direction: 1 | -1) {
  const next = { ...base }
  const change = (value: number) => direction === -1 ? Math.max(0, value - 1) : value + 1
  for (const item of items) {
    if (isNotificationRead(item)) continue
    // MESSAGE rows are no longer part of this feed. Keep the guard so an old
    // cached response cannot make chat unread state appear in notification
    // counters.
    if (item.category === 'messages') continue
    next.total = change(next.total)
    next.notifications = change(next.notifications)
    if (item.category === 'system') next.system = change(next.system)
    if (item.category === 'reply') next.replies = change(next.replies)
    if (item.category === 'like') next.likes = change(next.likes)
    if (item.category === 'application') next.friendRequests = change(next.friendRequests)
    if (item.category === 'feedback') {
      next.feedback = change(next.feedback)
      next.feedbackReplies = change(next.feedbackReplies)
    }
    if (item.category === 'review') next.review = change(next.review)
  }
  return next
}

function decrementUnreadSummary(base: UnreadSummary, items: UnifiedNotification[]): UnreadSummary {
  return mergeUnreadSummary(base, items, -1)
}

function incrementUnreadSummary(base: UnreadSummary, items: UnifiedNotification[]): UnreadSummary {
  return mergeUnreadSummary(base, items, 1)
}

type NoticeRowProps = {
  item: UnifiedNotification
  render: (item: UnifiedNotification) => ReactNode
  updating: boolean
  replying: boolean
  sending: string | null
  draft: string
  replyStatus: string
  likePending: boolean
  category: NotificationCategory
  siteLogoUrl?: string | null
}

const MemoizedNoticeRow = memo(function MemoizedNoticeRow({ item, render }: NoticeRowProps) {
  return render(item)
})

export function NotificationsClient({
  viewerId,
  initialNotifications,
  initialPagination,
  initialCategory = 'all',
  initialSnapshotAt,
  canReview = false,
  siteLogoUrl,
  initialLoadError = null,
  initialLoadWarning = null,
}: {
  viewerId: string
  initialNotifications: UnifiedNotification[]
  initialPagination: NotificationPagination
  initialCategory?: NotificationCategory
  initialSnapshotAt?: number
  canReview?: boolean
  siteLogoUrl?: string | null
  initialLoadError?: string | null
  initialLoadWarning?: string | null
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const searchParamsString = searchParams.toString()
  const searchParamsStringRef = useRef(searchParamsString)
  searchParamsStringRef.current = searchParamsString
  const { summary: sharedSummary, summaryAvailable, updateSummary, refresh: refreshUnreadSummary } = useNotificationSummary()
  const [notifications, setNotifications] = useState(initialNotifications)
  const notificationsRef = useRef(notifications)
  notificationsRef.current = notifications
  const accountRetiredRef = useRef(false)
  const [reviewDenied, setReviewDenied] = useState(false)
  const reviewAllowed = canReview && !reviewDenied
  const [pagination, setPagination] = useState(initialPagination)
  const unreadSummary = sharedSummary
  const dockUnread = deriveFriendDockUnread(sharedSummary, summaryAvailable, null).combined
  const visibleUnreadCount = notifications.filter((item) => !isNotificationRead(item)).length
  const unreadCount = summaryAvailable && unreadSummary.total >= visibleUnreadCount ? unreadSummary.total : null
  const initialVisibleCategory = initialCategory === 'review' && !canReview ? 'all' : initialCategory
  const parsedCategory = parseNotificationCategory(searchParams.get('category'))
  const activeCategory = parsedCategory === 'review' && !reviewAllowed ? 'all' : parsedCategory
  const [isSwitchingList, setIsSwitchingList] = useState(false)
  const lastVisitedPage = useRef(new Map<NotificationCategory, number>())
  const scrollByView = useRef(new Map<NotificationCategory, number>())
  const previousView = useRef<string | null>(null)
  const lastCategoryCounts = useRef<Record<NotificationCategory, number> | null>(null)
  const dirtyCategories = useRef(new Set<NotificationCategory>())
  const listSummaryRevision = useRef(0)
  const checkedMismatch = useRef<string | null>(null)
  const revalidateAfter = 15_000


  const [isUpdating, setIsUpdating] = useState(false)
  const [replyingKey, setReplyingKey] = useState<string | null>(null)
  const replyingKeyRef = useRef(replyingKey)
  replyingKeyRef.current = replyingKey
  const listAnchorRef = useRef<{ key: string; y: number } | null>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [replyStatus, setReplyStatus] = useState<Record<string, string>>({})
  const [replyAcknowledgement, setReplyAcknowledgement] = useState('')
  useEffect(() => {
    if (!replyAcknowledgement) return
    const timer = window.setTimeout(() => setReplyAcknowledgement(''), 5000)
    return () => window.clearTimeout(timer)
  }, [replyAcknowledgement])
  const [sendingReply, setSendingReply] = useState<string | null>(null)
  const optimisticReadRef = useRef<Map<string, Date>>(new Map())
  const notificationListRequestRef = useRef<{ key: string; promise: Promise<void>; controller: AbortController; summaryRevision: number } | null>(null)
  const notificationListRequestSequenceRef = useRef(0)
  // 进行中的已读请求（按 source:id 去重），避免同一条通知连点导致重复请求 / 未读数重复扣减。
  const markingReadRef = useRef<Set<string>>(new Set())
  // 进行中的回复类快捷点赞请求（按 source:id 去重），防止重复点击导致点赞状态抖动 / 重复写库。
  const commentLikePendingRef = useRef<Set<string>>(new Set())
  const [commentLikePending, setCommentLikePending] = useState<Set<string>>(new Set())
  // 清除二次确认：第一次点击只打开确认框，确认后才真正调用删除接口。
  const [clearConfirm, setClearConfirm] = useState<{ title: string; description: string; items: UnifiedNotification[]; all?: boolean } | null>(null)
  const [isClearing, setIsClearing] = useState(false)
  const [actionError, setActionError] = useState('')
  const [allReadError, setAllReadError] = useState('')
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false)
  const [isMarkingCategoryRead, setIsMarkingCategoryRead] = useState(false)
  const categoryReadPending = useRef(false)
  const [loadError, setLoadError] = useState(initialLoadError || '')
  const [loadWarning, setLoadWarning] = useState(initialLoadWarning || '')
  const [selectedSystemNotification, setSelectedSystemNotification] = useState<UnifiedNotification | null>(null)
  const [selectedActor, setSelectedActor] = useState<SelectedActor | null>(null)
  const actorProfileRequestRef = useRef<{ key: string; controller: AbortController } | null>(null)

  useEffect(() => () => {
    actorProfileRequestRef.current?.controller.abort()
  }, [])

  const mergeServerNotifications = useCallback((serverNotifications: UnifiedNotification[], nextPagination?: NotificationPagination, preservePosition = false) => {
    if (accountRetiredRef.current) return
    const keepEditing = preservePosition && replyingKeyRef.current !== null
    if (preservePosition && (window.scrollY > 80 || keepEditing)) {
      const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-notification-key]'))
      const preferred = rows.find(row => row.dataset.notificationKey === replyingKeyRef.current && row.getBoundingClientRect().top >= 0)
      const serverKeys = new Set(serverNotifications.map(notificationKey))
      const candidates = rows.filter(row => row.dataset.notificationKey && serverKeys.has(row.dataset.notificationKey) && row.getBoundingClientRect().top >= 90 && row.getBoundingClientRect().top < window.innerHeight)
      const firstVisible = candidates.find(row => row.querySelector('.is-unread')) || candidates[0]
      const anchor = preferred || firstVisible
      if (anchor?.dataset.notificationKey) listAnchorRef.current = { key: anchor.dataset.notificationKey, y: anchor.getBoundingClientRect().top }
    }
    const merged = filterDismissedSystemNotifications(viewerId, serverNotifications).map((item) => {
      const key = notificationReadKey(item)
      if (isNotificationRead(item)) {
        optimisticReadRef.current.delete(key)
        return item
      }
      const receipt = notificationReadMemory.get(viewerId, key)
      const optimisticReadAt = optimisticReadRef.current.get(key) ?? (receipt ? new Date(receipt) : undefined)
      return optimisticReadAt
        ? { ...item, isRead: true, read: true, readAt: optimisticReadAt }
        : item
    })
    setNotifications((current) => {
      // Server rank is authoritative; never keep an unverified or inaccessible row.
      const unique = new Map(merged.map(item => [notificationKey(item), item]))
      const before = new Map(current.map(item => [notificationKey(item), item]))
      const keys = Array.from(unique.keys())
      // Preserve only a verified active composer, not the rank of ordinary rows.
      const editingKey = keepEditing ? replyingKeyRef.current : null
      if (editingKey && unique.has(editingKey) && before.has(editingKey)) {
        const oldIndex = current.findIndex(row => notificationKey(row) === editingKey)
        keys.splice(keys.indexOf(editingKey), 1)
        keys.splice(Math.min(oldIndex, keys.length), 0, editingKey)
      }
      const next = keys.map(key => {
        const item = unique.get(key)!
        const previous = before.get(key)
        return previous && JSON.stringify(previous) === JSON.stringify(item) ? previous : item
      })
      if (next.length === current.length && next.every((item, index) => item === current[index])) {
        listAnchorRef.current = null
        return current
      }
      return next
    })
    if (nextPagination) setPagination(nextPagination)
  }, [viewerId])

  useLayoutEffect(() => {
    const anchor = listAnchorRef.current
    if (!anchor) return
    listAnchorRef.current = null
    const node = Array.from(document.querySelectorAll<HTMLElement>('[data-notification-key]')).find(row => row.dataset.notificationKey === anchor.key)
    if (node) {
      const delta = node.getBoundingClientRect().top - anchor.y
      if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'auto' })
    }
  }, [notifications])

  useEffect(() => {
    const retire = () => {
      accountRetiredRef.current = true
      notificationListRequestRef.current?.controller.abort()
      notificationListRequestSequenceRef.current += 1
      setNotifications([])
      setReplyingKey(null)
      setReplyDrafts({})
      setSelectedActor(null)
      setSelectedSystemNotification(null)
      setClearConfirm(null)
    }
    window.addEventListener('ecfc:account-view-invalidated', retire)
    return () => window.removeEventListener('ecfc:account-view-invalidated', retire)
  }, [])

  const currentPage = Math.max(1, Number.parseInt(new URLSearchParams(searchParamsString).get('page') || '1', 10) || 1)
  const buildNotificationHref = useCallback((page: number, category = activeCategory) => {
    const next = new URLSearchParams(searchParamsStringRef.current)
    if (page <= 1) next.delete('page')
    else next.set('page', String(page))
    if (category === 'all') next.delete('category')
    else next.set('category', category)
    const query = next.toString()
    return `/notifications${query ? `?${query}` : ''}`
  }, [activeCategory])

  const viewKey = String(currentPage) + ':' + activeCategory

  const refreshNotifications = useCallback(() => {
    if (accountRetiredRef.current) return Promise.resolve()
    const requestKey = `${currentPage}:${activeCategory}`
    if (notificationListRequestRef.current?.key === requestKey) return notificationListRequestRef.current.promise
    notificationListRequestRef.current?.controller.abort()
    const requestSequence = ++notificationListRequestSequenceRef.current
    const memoryGeneration = listMemory.open(viewerId)
    const summaryRevision = listSummaryRevision.current
    const controller = new AbortController()
    const request = (async () => {
      try {
        const params = new URLSearchParams({ page: String(currentPage), pageSize: String(NOTIFICATION_LIST_PAGE_SIZE) })
        if (activeCategory !== 'all') params.set('category', activeCategory)
        const response = await fetch(`/api/notifications?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const data = await response.json().catch(() => null) as {
          notifications?: UnifiedNotification[]
          page?: number
          pageSize?: number
          total?: number
          totalPages?: number
          message?: string
          degraded?: boolean
          failed?: boolean
        } | null
        if (requestSequence !== notificationListRequestSequenceRef.current || listMemory.generationFor(viewerId) !== memoryGeneration) return
        if (!response.ok) {
          if (response.status === 403 && activeCategory === 'review') {
            // A revoked permission is not a transient network error: never
            // leave a previously authorized reviewer snapshot on screen.
            listMemory.invalidate(() => true)
            setNotifications([])
            setReviewDenied(true)
            setReplyingKey(null)
            setReplyDrafts({})
            return
          }
          // Keep the last successfully rendered list visible while exposing the
          // failure. Pagination is reset below so stale navigation is hidden.
          setPagination({ page: 1, pageSize: NOTIFICATION_LIST_PAGE_SIZE, total: 0, totalPages: 1 })
          setLoadError(data?.message || '通知加载失败，请重试')
          setLoadWarning('')
          return
        }
        if (Array.isArray(data?.notifications)) {
          if (data.failed) {
            setPagination({ page: 1, pageSize: NOTIFICATION_LIST_PAGE_SIZE, total: 0, totalPages: 1 })
            setLoadError('通知加载失败，请重试')
            setLoadWarning('')
            return
          }
          const degradedWithoutItems = data.degraded === true && data.notifications.length === 0
          if (degradedWithoutItems) {
            setPagination({ page: 1, pageSize: NOTIFICATION_LIST_PAGE_SIZE, total: 0, totalPages: 1 })
            setLoadError('通知加载失败，请重试')
            setLoadWarning('')
            return
          }
          setLoadError('')
          setLoadWarning(data.degraded ? '部分通知暂时无法加载，请点击重试' : '')
          const nextPagination = typeof data.page === 'number' && typeof data.pageSize === 'number' && typeof data.total === 'number' && typeof data.totalPages === 'number'
            ? { page: data.page, pageSize: data.pageSize, total: data.total, totalPages: data.totalPages }
            : undefined
          let displayRows = data.notifications
          const editingKey = replyingKeyRef.current
          // A newly-arrived notification can push the active composer across
          // an offset page boundary. Verify it in at most two adjacent pages
          // before retaining the row; never carry a denied/deleted snapshot.
          if (editingKey && !data.degraded && nextPagination &&
              !displayRows.some(row => notificationKey(row) === editingKey) &&
              notificationsRef.current.some(row => notificationKey(row) === editingKey)) {
            const adjacentPages = [nextPagination.page + 1, nextPagination.page - 1].filter(page => page >= 1 && page <= nextPagination.totalPages)
            for (const adjacentPage of adjacentPages) {
              try {
                const adjacentParams = new URLSearchParams(params)
                adjacentParams.set('page', String(adjacentPage))
                const adjacent = await fetch(`/api/notifications?${adjacentParams.toString()}`, { cache: 'no-store', signal: controller.signal })
                if (!adjacent.ok) continue
                const adjacentData = await adjacent.json() as { notifications?: UnifiedNotification[]; failed?: boolean; degraded?: boolean }
                if (!Array.isArray(adjacentData.notifications) || adjacentData.failed || adjacentData.degraded) continue
                const verified = adjacentData.notifications.find(row => notificationKey(row) === editingKey && row.replyTarget && !row.replyDisabledReason)
                if (verified && replyingKeyRef.current === editingKey) {
                  displayRows = [...displayRows, verified]
                  break
                }
              } catch { if (controller.signal.aborted) return }
            }
          }
          if (requestSequence !== notificationListRequestSequenceRef.current || listMemory.generationFor(viewerId) !== memoryGeneration) return
          mergeServerNotifications(displayRows, nextPagination, true)
          if (!data.degraded && nextPagination && nextPagination.page === currentPage) {
            listMemory.put(viewerId, memoryGeneration, requestKey, { items: data.notifications, pagination: nextPagination, validatedAt: Date.now() })
          }
          if (nextPagination && nextPagination.page !== currentPage) {
            window.history.replaceState(null, '', buildNotificationHref(nextPagination.page))
          }
        }
      } catch {
        if (controller.signal.aborted) return
        if (requestSequence === notificationListRequestSequenceRef.current && listMemory.generationFor(viewerId) === memoryGeneration) {
          setLoadError('通知加载失败，请重试')
          setLoadWarning('')
        }
      }
    })()
    notificationListRequestRef.current = { key: requestKey, promise: request, controller, summaryRevision }
    void request.finally(() => {
      if (notificationListRequestRef.current?.promise === request) {
        notificationListRequestRef.current = null
        setIsSwitchingList(false)
      }
    })
    return request
  }, [activeCategory, buildNotificationHref, currentPage, mergeServerNotifications, viewerId])

  const latestListRefresh = useRef(refreshNotifications)
  latestListRefresh.current = refreshNotifications
  const revalidateReadRanking = () => {
    listMemory.invalidate(() => true)
    notificationListRequestRef.current?.controller.abort()
    notificationListRequestRef.current = null
    notificationListRequestSequenceRef.current += 1
    void latestListRefresh.current()
  }

  const previousReplyingKey = useRef<string | null>(null)
  useEffect(() => {
    const wasEditing = previousReplyingKey.current
    previousReplyingKey.current = replyingKey
    if (wasEditing && !replyingKey && !accountRetiredRef.current) {
      void refreshNotifications()
    }
  }, [replyingKey, refreshNotifications])

  useLayoutEffect(() => {
    notificationReadMemory.open(viewerId)
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId)) || '{}') as Record<string, string>
      Object.entries(stored).forEach(([key, value]) => {
        const readAt = new Date(value)
        if (!Number.isNaN(readAt.getTime())) optimisticReadRef.current.set(key, readAt)
      })
      window.sessionStorage.removeItem(notificationStorageKey(OPTIMISTIC_READ_STORAGE_KEY, viewerId))
    } catch {
      // Ignore malformed return state.
    }
    const generation = listMemory.open(viewerId)
    const initialKey = String(initialPagination.page) + ':' + initialVisibleCategory
    const snapshot = initialLoadError || initialLoadWarning ? listMemory.get(viewerId, initialKey) : undefined
    if (snapshot) mergeServerNotifications(snapshot.items, snapshot.pagination)
    else mergeServerNotifications(initialNotifications, initialPagination)
    if (!initialLoadError && !initialLoadWarning) {
      listMemory.put(viewerId, generation, initialKey, { items: initialNotifications, pagination: initialPagination, validatedAt: initialSnapshotAt ?? Date.now() })
    }
    setLoadError(initialLoadError || '')
    setLoadWarning(initialLoadWarning || '')
  }, [initialLoadError, initialLoadWarning, initialNotifications, initialPagination, initialVisibleCategory, initialSnapshotAt, mergeServerNotifications, viewerId])

  useEffect(() => {
    let initialPageShow = true
    const sync = (event?: Event) => {
      if (event?.type === 'pageshow' && initialPageShow) {
        // The server component already supplied the first page. A pageshow
        // event is still useful for bfcache restores, but must not duplicate
        // the first navigation request.
        initialPageShow = false
        return
      }
      if (document.visibilityState === 'visible') void refreshNotifications()
    }
    const onRealtimeEvent = (event: Event) => {
      const detail = (event as CustomEvent<Parameters<typeof shouldRefreshNotificationList>[0]>).detail
      if (detail && shouldRefreshNotificationList(detail)) {
        const pending = notificationListRequestRef.current
        notificationListRequestRef.current = null
        notificationListRequestSequenceRef.current += 1
        pending?.controller.abort()
        listMemory.invalidate(() => true)
        sync()
      }
    }
    window.addEventListener('pageshow', sync)
    window.addEventListener('online', sync)
    window.addEventListener('realtime:event', onRealtimeEvent)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('pageshow', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('realtime:event', onRealtimeEvent)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [refreshNotifications])

  useEffect(() => {
    const updateRemark = (event: Event) => {
      const detail = (event as CustomEvent<{ targetUserId?: string; remark?: string | null }>).detail
      if (!detail?.targetUserId) return
      const friendRemark = normalizeFriendRemark(detail.remark)
      setNotifications((current) => current.map((item) => {
        const actorProfile = item.actorProfile
        if (!actorProfile || actorProfile.id !== detail.targetUserId) return item
        const nextName = getFriendDisplayName({
          nickname: actorProfile.nickname,
          friendRemark,
          isFriendContext: actorProfile.relationshipStatus === 'FRIEND',
        })
        return {
          ...item,
          actorName: nextName,
          title: replaceNotificationActorPrefix(item.title, item.actorName, nextName) || item.title,
          content: replaceNotificationActorPrefix(item.content, item.actorName, nextName),
          actorProfile: { ...actorProfile, friendRemark, displayName: nextName },
        }
      }))
      setSelectedActor((current) => {
        if (!current || current.friend.id !== detail.targetUserId) return current
        const nextName = getFriendDisplayName({
          nickname: current.friend.nickname,
          friendRemark,
          isFriendContext: current.friend.relationshipStatus === 'FRIEND',
        })
        return { ...current, friend: { ...current.friend, friendRemark, displayName: nextName } }
      })
      void refreshNotifications()
    }
    window.addEventListener('friend-remark:updated', updateRemark)
    return () => window.removeEventListener('friend-remark:updated', updateRemark)
  }, [refreshNotifications])

  useEffect(() => () => {
    notificationListRequestRef.current?.controller.abort()
  }, [])

  useEffect(() => {
    const saved = window.sessionStorage.getItem(notificationStorageKey('notifications:return-state', viewerId))
    if (!saved) return
    window.sessionStorage.removeItem(notificationStorageKey('notifications:return-state', viewerId))
    try {
      const state = JSON.parse(saved) as { category?: NotificationCategory; scrollY?: number }
      if (state.category && state.category !== parseNotificationCategory(new URLSearchParams(window.location.search).get('category'))) return
      window.requestAnimationFrame(() => window.scrollTo({ top: Number(state.scrollY) || 0, behavior: 'auto' }))
    } catch {
      // Ignore stale navigation state.
    }
  }, [viewerId])

  const categoryCounts = useMemo(() => summaryAvailable ? ({
    all: unreadSummary.total,
    reply: unreadSummary.replies,
    like: unreadSummary.likes,
    application: unreadSummary.friendRequests,
    feedback: unreadSummary.feedback,
    system: unreadSummary.system,
    review: unreadSummary.review,
  } satisfies Record<NotificationCategory, number>) : null, [summaryAvailable, unreadSummary])

  const visibleUnreadByCategory = useMemo(() => {
    const counts: Partial<Record<NotificationCategory, number>> = { all: 0 }
    for (const row of notifications) {
      if (isNotificationRead(row)) continue
      counts.all = (counts.all || 0) + 1
      const category = parseNotificationCategory(row.category)
      if (category !== 'all') counts[category] = (counts[category] || 0) + 1
    }
    return counts
  }, [notifications])

  const displayCategoryCount = (category: NotificationCategory) => {
    const count = categoryCounts?.[category]
    if (count === undefined) return '—'
    const visible = visibleUnreadByCategory[category] || 0
    return visible > count ? '待同步' : count
  }

  // A badge can already be fresh while Next restores an older list snapshot.
  // Do not refresh on every summary event: only changed list categories or a
  // genuine contradiction (more unread than the snapshot has rows) need a GET.
  useEffect(() => {
    if (!categoryCounts) return
    const previous = lastCategoryCounts.current
    lastCategoryCounts.current = categoryCounts
    if (!previous) return
    for (const category of Object.keys(categoryCounts) as NotificationCategory[]) {
      if (categoryCounts[category] === previous[category]) continue
      listSummaryRevision.current += 1
      dirtyCategories.current.add(category)
      dirtyCategories.current.add('all')
    }
  }, [categoryCounts])
  const visibleCategories = useMemo(
    () => (Object.keys(categoryLabels) as NotificationCategory[]).filter((category) => reviewAllowed || category !== 'review'),
    [reviewAllowed],
  )

  const filteredNotifications = useMemo(() => {
    if (activeCategory === 'all') return notifications
    return notifications.filter((item) => item.category === activeCategory)
  }, [activeCategory, notifications])

  useEffect(() => {
    const previous = previousView.current
    previousView.current = viewKey
    lastVisitedPage.current.set(activeCategory, currentPage)
    if (previous === null || previous === viewKey) {
      if (initialSnapshotAt !== undefined && Date.now() - initialSnapshotAt > revalidateAfter) void refreshNotifications()
      return
    }
    notificationListRequestRef.current?.controller.abort()
    notificationListRequestRef.current = null
    notificationListRequestSequenceRef.current += 1
    setLoadError('')
    setLoadWarning('')
    const cached = listMemory.get(viewerId, viewKey)
    if (cached) {
      mergeServerNotifications(cached.items, cached.pagination)
      setIsSwitchingList(false)
      if (Date.now() - (cached.validatedAt ?? 0) > revalidateAfter) void refreshNotifications()
    } else {
      setNotifications([])
      setPagination({ page: currentPage, pageSize: NOTIFICATION_LIST_PAGE_SIZE, total: 0, totalPages: 1 })
      setIsSwitchingList(true)
      void refreshNotifications()
    }
  }, [activeCategory, currentPage, initialSnapshotAt, mergeServerNotifications, refreshNotifications, viewerId, viewKey])

  useEffect(() => {
    if (document.visibilityState !== 'visible' || isSwitchingList || loadError) return
    const needsSummarySync = dirtyCategories.current.delete(activeCategory)
    const count = categoryCounts?.[activeCategory]
    const visibleUnread = notifications.filter(item => !isNotificationRead(item)).length
    const mismatch = count !== undefined && (visibleUnread > count || count > pagination.total
      || currentPage === 1 && pagination.totalPages === 1 && count > visibleUnread)
    const mismatchKey = mismatch ? String(viewerId) + ':' + viewKey + ':' + count : null
    const unseenMismatch = mismatchKey !== null && checkedMismatch.current !== mismatchKey
    if (mismatchKey === null || unseenMismatch) checkedMismatch.current = mismatchKey
    const pending = notificationListRequestRef.current
    if (needsSummarySync && pending?.key === viewKey && pending.summaryRevision < listSummaryRevision.current) {
      notificationListRequestRef.current = null
      notificationListRequestSequenceRef.current += 1
      pending.controller.abort()
    }
    if (unseenMismatch) void refreshUnreadSummary()
    if (needsSummarySync || unseenMismatch) void refreshNotifications()
  }, [activeCategory, categoryCounts, currentPage, isSwitchingList, loadError, notifications, pagination.total, pagination.totalPages, refreshNotifications, refreshUnreadSummary, viewerId, viewKey])
  useEffect(() => {
    if (isSwitchingList) return
    const top = scrollByView.current.get(activeCategory) || 0
    if (!top) return
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top, behavior: 'auto' }))
    return () => window.cancelAnimationFrame(frame)
  }, [activeCategory, isSwitchingList, viewKey])

  useLayoutEffect(() => {
    const tabs = tabsRef.current
    const selected = tabs?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!tabs || !selected) return
    const box = tabs.getBoundingClientRect()
    const tab = selected.getBoundingClientRect()
    if (tab.left < box.left) tabs.scrollLeft -= box.left - tab.left
    else if (tab.right > box.right) tabs.scrollLeft += tab.right - box.right
  }, [activeCategory])

  function goToPage(nextPage: number) {
    const safePage = Math.min(Math.max(1, Math.trunc(nextPage) || 1), Math.max(1, pagination.totalPages))
    if (safePage === currentPage) return
    scrollByView.current.delete(activeCategory)
    window.history.pushState(null, '', buildNotificationHref(safePage))
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  function selectCategory(category: NotificationCategory) {
    if (category === activeCategory) return
    scrollByView.current.set(activeCategory, window.scrollY)
    window.history.pushState(null, '', buildNotificationHref(lastVisitedPage.current.get(category) || 1, category))
    if (!scrollByView.current.has(category)) window.scrollTo({ top: 0, behavior: 'auto' })
  }

  /**
   * Buttons of the Shun notice detail.
   *
   * A plain "your fee was taken" notice gets one primary「前往调查」; a letter
   * notice gets「打开神秘来信」first and「前往调查」next to it, because the
   * victim must never be forced to read the letter before investigating.
   */
  function shunNotificationActions(item: UnifiedNotification) {
    const round = shunRoundNotification(item)
    if (!round) return undefined
    const capture = isShunCaptureKind(round.kind)
    // Capture notices lead with the counter note (when one exists) and always
    // keep 「查看调查结果」 next to it. Take notices keep their original order.
    if (capture) {
      const letter = captureLetterHref(item)
      const investigate = captureResultHref(item)
      return [
        ...(letter ? [{
          label: CAPTURE_LETTER_ENTRY_LABEL,
          onClick: () => { setSelectedSystemNotification(null); router.push(letter) },
        }] : []),
        ...(investigate ? [{
          label: CAPTURE_RESULT_ENTRY_LABEL,
          onClick: () => { setSelectedSystemNotification(null); router.push(investigate) },
        }] : []),
      ]
    }
    const letter = shunLetterHref(item)
    const investigate = shunInvestigationHref(item)
    return [
      ...(letter ? [{
        label: ANONYMOUS_LETTER_ENTRY_LABEL,
        onClick: () => { setSelectedSystemNotification(null); router.push(letter) },
      }] : []),
      ...(investigate ? [{
        label: SHUN_INVESTIGATE_ENTRY_LABEL,
        onClick: () => { setSelectedSystemNotification(null); router.push(investigate) },
      }] : []),
    ]
  }

  function openSystemNotification(item: UnifiedNotification) {
    // Open from the current row snapshot, while the existing markRead helper
    // keeps the shared unread summary and list state authoritative.
    void markRead(item)
    setSelectedSystemNotification(item)
  }

  async function markRead(item: UnifiedNotification): Promise<boolean> {
    if (accountRetiredRef.current) return false
    if (isNotificationRead(item)) return true

    listMemory.invalidate(() => true)
    const itemKey = notificationReadKey(item)
    const matchesItem = (row: UnifiedNotification) => notificationReadKey(row) === itemKey
    // 同一条通知已读请求进行中时不重复发起（连点 / 双击只算一次）。
    if (markingReadRef.current.has(itemKey)) return true
    markingReadRef.current.add(itemKey)
    const receiptGeneration = notificationReadMemory.open(viewerId)
    const optimisticReadAt = new Date()
    optimisticReadRef.current.set(itemKey, optimisticReadAt)
    updateSummary((current) => decrementUnreadSummary(current, [item]))
    // Update the card before waiting for the network. If the request fails,
    // the exact optimistic row is restored below.
    setNotifications((current) => current.map((row) => matchesItem(row)
      ? { ...row, isRead: true, read: true, readAt: optimisticReadAt }
      : row))
    setIsUpdating(true)

    try {
      const response = await fetch(`/api/notifications/${item.id}/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: item.source, createdAt: item.createdAt }),
        // Keep the write alive when a card immediately navigates away.
        keepalive: true,
      })
      const data = await response.json().catch(() => null) as NotificationReadResponse | null
      if (accountRetiredRef.current) return false
      if (!response.ok || data?.ok !== true) {
        optimisticReadRef.current.delete(itemKey)
        removePersistedOptimisticRead(viewerId, itemKey)
        setNotifications((current) => current.map((row) => matchesItem(row) && row.readAt === optimisticReadAt
          ? { ...row, isRead: item.isRead, read: item.read, readAt: item.readAt }
          : row))
        updateSummary((current) => incrementUnreadSummary(current, [item]))
        void refreshUnreadSummary()
        return false
      }

      const persistedReadAt = data?.readAt === null
        ? null
        : data?.readAt
          ? new Date(data.readAt)
          : optimisticReadAt
      const safeReadAt = persistedReadAt && Number.isNaN(persistedReadAt.getTime()) ? optimisticReadAt : persistedReadAt
      notificationReadMemory.put(viewerId, receiptGeneration, itemKey, (safeReadAt ?? optimisticReadAt).toISOString())
      if (notificationReadMemory.generationFor(viewerId) === receiptGeneration) {
        persistOptimisticRead(viewerId, itemKey, safeReadAt ?? optimisticReadAt)
      }
      setNotifications((current) => current.map((row) => matchesItem(row)
        ? { ...row, isRead: true, read: true, readAt: safeReadAt }
        : row))
      // The persisted read changes global rank; refill from the authoritative
      // page rather than sorting only loaded rows or waiting for a later refresh.
      revalidateReadRanking()
      void refreshUnreadSummary()
      return true
    } catch (reason) {
      optimisticReadRef.current.delete(itemKey)
      removePersistedOptimisticRead(viewerId, itemKey)
      setNotifications((current) => current.map((row) => matchesItem(row) && row.readAt === optimisticReadAt
        ? { ...row, isRead: item.isRead, read: item.read, readAt: item.readAt }
        : row))
      updateSummary((current) => incrementUnreadSummary(current, [item]))
      void refreshUnreadSummary()
      if (process.env.NODE_ENV === 'development') console.error('[notification:mark-read]', reason)
      return false
    } finally {
      markingReadRef.current.delete(itemKey)
      setIsUpdating(false)
    }
  }

  // 回复类通知的快捷点赞：点赞目标为 replyLikeTargetId（被对方回复的那条内容本身——
  // 帖子回复=对方新回复的 reply id、评论回复=对方的每日留言评论 id、留言墙=对方新留言的 message id）。
  // 按 replySourceKind 路由到对应既有点赞 API：帖子回复→/api/replies、留言墙→/api/profile-wall、
  // 评论回复→/api/daily-message-comments。乐观切换状态、失败回滚、按 source:id 防重复点击；
  // onClick 已 stopPropagation，不会触发整卡已读/跳转。状态与详情页保持一致（复用同一端点）。
  async function toggleReplyLike(item: UnifiedNotification): Promise<void> {
    const targetId = item.replyLikeTargetId
    const currentState = item.replyLikeState
    const sourceKind = item.replySourceKind
    // 仅当存在合法点赞目标且来源支持快捷点赞时才继续（feedback 等不支持类型不会走到这里）。
    if (!targetId || !currentState || !isReplyLikeSupported(sourceKind)) return
    const itemKey = notificationKey(item)
    if (commentLikePendingRef.current.has(itemKey)) return
    commentLikePendingRef.current.add(itemKey)
    setCommentLikePending((current) => {
      const next = new Set(current)
      next.add(itemKey)
      return next
    })

    const nextLiked = !currentState.liked
    const nextLikeCount = Math.max(0, currentState.likeCount + (nextLiked ? 1 : -1))
    const optimisticState = { liked: nextLiked, likeCount: nextLikeCount }
    setNotifications((current) => current.map((row) => (
      notificationKey(row) === itemKey ? { ...row, replyLikeState: optimisticState } : row
    )))
    try {
      // 端点 / 方法由纯函数按来源路由（不新增模型 / 端点）：
      // 帖子回复 → /api/replies/[replyId]/like；留言墙 → /api/profile-wall/[messageId]/like；
      // 评论回复 → /api/daily-message-comments/[commentId]/like。
      const endpoint = resolveReplyLikeEndpoint(sourceKind, targetId, nextLiked)
      const response = await fetch(endpoint.url, { method: endpoint.method })
      if (!response.ok) throw new Error('点赞请求失败')
      const data = await response.json().catch(() => null)
      // 不同端点返回字段名不同（isLiked / liked），统一由纯函数归一化。
      const resolved = normalizeReplyLikeResponse(sourceKind, data)
      if (resolved) {
        setNotifications((current) => current.map((row) => (
          notificationKey(row) === itemKey
            ? { ...row, replyLikeState: resolved }
            : row
        )))
      }
    } catch {
      // 失败回滚到操作前的点赞状态。
      setNotifications((current) => current.map((row) => (
        notificationKey(row) === itemKey ? { ...row, replyLikeState: currentState } : row
      )))
    } finally {
      commentLikePendingRef.current.delete(itemKey)
      setCommentLikePending((current) => {
        const next = new Set(current)
        next.delete(itemKey)
        return next
      })
    }
  }

  // 进入通知目标页：标记已读 + 记录返回状态 + 跳转。返回 false 表示该通知无跳转目标（仅标记已读）。
  async function navigateToNotification(item: UnifiedNotification, resolvedTarget?: string | null): Promise<boolean> {
    // The caller may already have resolved a letter target (including a link
    // rebuilt from the trusted notification key), so prefer it when present.
    const target = resolvedTarget || getNotificationTarget(item)
    const feeEntry = item.source === 'personal' ? readRewardNoticeLink(item.link) : null
    if (feeEntry) {
      void markRead(item)
      const handled = !window.dispatchEvent(new CustomEvent('friend-dock:open',{cancelable:true,detail:{action:'fee-history',recordId:feeEntry.recordId}}))
      if (!handled) router.push(item.link!)
      return true
    }
    await markRead(item)
    if (!target) return false
    window.sessionStorage.setItem(notificationStorageKey('notifications:return-state', viewerId), JSON.stringify({
      category: activeCategory,
      scrollY: window.scrollY,
    }))
    const url = new URL(target, window.location.origin)
    if (url.origin === window.location.origin && /^\/(?:posts\/|clinic\/|checkin(?:\/|$)|feedback\/[A-Za-z0-9_-]+\/?$|user\/[^/]+\/wall(?:\/|$))/.test(url.pathname)) {
      // Destination pages have a legacy resource-wide read action when opened
      // normally. Opening one notification must never clear its siblings.
      url.searchParams.set('notificationEntry', '1')
      router.push(url.pathname + url.search + url.hash)
    } else {
      router.push(target)
    }
    return true
  }

  async function openNotification(event: MouseEvent<HTMLAnchorElement>, item: UnifiedNotification) {
    event.preventDefault()
    await navigateToNotification(item, shunLetterHref(item))
  }

  async function sendDirectReply(item: UnifiedNotification, payload: NotificationReplyPayload) {
    if (accountRetiredRef.current) return
    const key = `${item.source}:${item.id}`
    const target = item.replyTarget
    const content = payload.content.trim()
    const hasRichContent = Boolean(content || payload.imageUrls.length || payload.stickerId || payload.voiceResourceId)
    if (!target || !hasRichContent || sendingReply || payload.voiceResourceId&&target.kind!=='post') return

    const request = target.kind === 'post'
      ? {
          url: `/api/posts/${target.resourceId}/replies`,
          body: {
            content: payload.content,
            parentId: target.parentId,
            imageUrls: payload.imageUrls,
            mentions: payload.mentions,
            stickerId: payload.stickerId,
            ...(payload.voiceResourceId?{voiceResourceId:payload.voiceResourceId}:{}),
          },
        }
      : target.kind === 'daily-message'
        ? { url: `/api/daily-messages/${target.resourceId}/comments`, body: { content, parentId: target.parentId } }
        : target.kind === 'feedback'
          ? { url: `/api/feedback/${target.resourceId}/replies`, body: { content, attachments: [] } }
          : { url: '/api/profile-wall', body: { receiverUid: Number(target.resourceId), content, parentId: target.parentId } }

    setSendingReply(key)
    setReplyStatus((current) => ({ ...current, [key]: '' }))
    try {
      const response = await fetch(request.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body),
      })
      const data = await response.json().catch(() => ({})) as { message?: string }
      if (accountRetiredRef.current) return
      if (!response.ok) throw new Error(getReplyErrorMessage(response.status,data))
      setReplyDrafts((current) => ({ ...current, [key]: '' }))
      replyingKeyRef.current = null
      setReplyingKey(null)
      setReplyAcknowledgement('回复成功')
      setReplyStatus((current) => ({ ...current, [key]: '回复成功' }))
      await markRead(item)
    } catch (error) {
      setReplyStatus((current) => ({
        ...current,
        [key]: error instanceof Error ? error.message : '回复失败，请稍后重试',
      }))
    } finally {
      setSendingReply(null)
    }
  }

  async function markCurrentCategoryRead() {
    if (activeCategory === 'all') return
    await markBatchRead(activeCategory)
  }

  async function markAllRead() {
    await markBatchRead()
  }

  async function markBatchRead(category?: NotificationCategory) {
    if (accountRetiredRef.current || categoryReadPending.current) return
    categoryReadPending.current = true
    const setPending = category ? setIsMarkingCategoryRead : setIsMarkingAllRead
    setPending(true)
    setAllReadError('')
    try {
      const url = category ? '/api/notifications/read-all?category=' + encodeURIComponent(category) : '/api/notifications/read-all'
      const response = await fetch(url, { method: 'POST', keepalive: true })
      const data = await response.json().catch(() => null) as { ok?: boolean } | null
      if (accountRetiredRef.current) return
      if (!response.ok || data?.ok !== true) throw new Error('read-batch-failed')

      // Do not guess which IDs were read, or reset the summary to zero.
      // A same-ID aggregate may have new activity while the write runs.
      listMemory.invalidate(() => true)
      notificationListRequestRef.current?.controller.abort()
      notificationListRequestRef.current = null
      notificationListRequestSequenceRef.current += 1
      await Promise.all([refreshNotifications(), refreshUnreadSummary()])
    } catch {
      setAllReadError('操作失败，请重试')
    } finally {
      categoryReadPending.current = false
      setPending(false)
    }
  }

  async function clearNotifications(items: UnifiedNotification[], clearAll = false): Promise<boolean> {
    if (accountRetiredRef.current) return false
    items = items.filter(item => !isPostReviewAggregate(item))
    if (!clearAll && !items.length) return true
    listMemory.invalidate(() => true)
    // A list request started before the delete must not be allowed to put its
    // stale response back into the client after the delete succeeds.
    notificationListRequestRef.current?.controller.abort()
    notificationListRequestRef.current = null
    notificationListRequestSequenceRef.current += 1

    if (clearAll) {
      const response = await fetch('/api/notifications', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true }),
      })
      if (!response.ok || accountRetiredRef.current) return false
      const data = await response.json().catch(() => null) as { systemIds?: unknown } | null
      if (accountRetiredRef.current) return false
      const systemIds = Array.isArray(data?.systemIds)
        ? data.systemIds.filter((id): id is string => typeof id === 'string')
        : []
      rememberDismissedSystemIds(viewerId, systemIds)
      // The backend protects the live review todo even from "clear all".
      // Never zero the shared summary or discard that row locally.
      setNotifications((current) => current.filter(isPostReviewAggregate))
      if (currentPage !== 1) router.replace(buildNotificationHref(1), { scroll: false })
      await Promise.all([refreshNotifications(), refreshUnreadSummary()])
      return true
    }

    const personalIds = items.filter((item) => item.source === 'personal').map((item) => item.id)
    if (personalIds.length) {
      const response = await fetch('/api/notifications', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: personalIds }),
      })
      if (!response.ok || accountRetiredRef.current) return false
    }
    const systemIds = items.filter((item) => item.source === 'system').map((item) => item.id)
    if (systemIds.length) {
      const response = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: systemIds.map((id) => ({ id, source: 'system' })) }),
      })
      if (!response.ok || accountRetiredRef.current) return false
      rememberDismissedSystemIds(viewerId, systemIds)
    }
    const keys = new Set(items.map((item) => `${item.source}:${item.id}`))
    setNotifications((current) => current.filter((item) => !keys.has(`${item.source}:${item.id}`)))
    // 删除未读通知时未读数同步减少（删除已读通知不影响），随后由服务端汇总校正。
    updateSummary((current) => decrementUnreadSummary(current, items))
    await Promise.all([refreshNotifications(), refreshUnreadSummary()])
    return true
  }

  async function confirmClearNotifications() {
    if (!clearConfirm || isClearing) return
    setIsClearing(true)
    setActionError('')
    try {
      const ok = await clearNotifications(clearConfirm.items, clearConfirm.all === true)
      if (ok) {
        setClearConfirm(null)
      } else {
        setActionError('清除失败，请稍后重试')
      }
    } catch {
      setActionError('清除失败，请稍后重试')
    } finally {
      setIsClearing(false)
    }
  }

  function closeActorProfile() {
    actorProfileRequestRef.current?.controller.abort()
    actorProfileRequestRef.current = null
    setSelectedActor(null)
  }

  async function loadNotificationActorProfile(item: UnifiedNotification, key: string) {
    if (item.actorUid === null) return
    actorProfileRequestRef.current?.controller.abort()
    const controller = new AbortController()
    actorProfileRequestRef.current = { key, controller }
    setSelectedActor((current) => current?.key === key ? { ...current, loading: true, error: null } : current)
    try {
      const response = await fetch(`/api/friends/list?q=${encodeURIComponent(String(item.actorUid))}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      const data = await response.json().catch(() => null) as { results?: FriendDockUser[] } | null
      const friend = data?.results?.find((candidate) => candidate.uid === item.actorUid) || null
      if (!response.ok || !friend) throw new Error('actor profile unavailable')
      setSelectedActor((current) => current?.key === key
        ? { ...current, friend, unavailable: false, loading: false, error: null }
        : current)
    } catch {
      if (controller.signal.aborted) return
      setSelectedActor((current) => current?.key === key
        ? { ...current, loading: false, error: '用户资料加载失败，请重试' }
        : current)
    } finally {
      if (actorProfileRequestRef.current?.controller === controller) actorProfileRequestRef.current = null
    }
  }

  function renderNotification(item: UnifiedNotification) {
    const itemKey = `${item.source}:${item.id}`
    const category = (item.category || 'system') as NotificationCategory
    // 匿名信使用 SYSTEM 类型，但必须走独立入口（导航到顺大师自动开信）。
    const letterHref = shunLetterHref(item)
    const shunRound = shunRoundNotification(item)
    const systemNotification = isSystemNotification(item)
    const target = systemNotification ? null : (letterHref || getNotificationTarget(item))
    const systemLike = isSystemLikeNotification(item)
    const actorCardFriend = !systemLike ? getNotificationActorCardFriend(item) : null
    const isBirthday = isBirthdayNotification(item)
    const isUserReward = item.key?.startsWith('user-reward:') === true || item.key?.startsWith('global-points-grant:') === true
    const isTopicTaskReview = item.key?.startsWith('topic-v2-review:') === true
    const isGlobalPointsGrant = item.key?.startsWith('global-points-grant:') === true
    const isReplyNotification = item.type === 'REPLY' || item.category === 'feedback'
    const replyPreview = item.replyPreview?.trim() || null
    const protectedReview = isPostReviewAggregate(item)
    const fallbackContent = protectedReview && typeof item.pendingPostCount === 'number' && item.pendingPostCount > 0
      ? `当前有 ${item.pendingPostCount} 条帖子待审核`
      : item.content?.trim() || null
    const displayReplyPreview = replyPreview || fallbackContent
    const canDirectReply = isReplyNotification && Boolean(item.replyTarget && !item.replyDisabledReason)
    const smartEntry = getSmartEntry(item)
    const titleClass = isNotificationRead(item) ? 'font-semibold' : 'font-extrabold'
    // 生日通知分类文字显示为「今日」（仅前端展示，不动数据库枚举）
    const originalLabel = (isBirthday ? '今日' : item.typeLabel)?.trim() || null
    const displayLabel = originalLabel === '系统' ? '医务部' : originalLabel
    const hasDisplayLabel = Boolean(displayLabel?.trim())
    const unreadLabel = isNotificationRead(item) ? null : '未读'
    const displayActorName = item.actorName?.trim() || null
    // 来源标签：基于真实 replySourceKind（不靠文案猜测），与「未读」并列但视觉独立。
    const sourceLabel = getReplySourceLabel(item.replySourceKind)
    // 回复通知标题优化：移除固定标题（如「你的帖子有新回复」），直接用「用户名：回复内容」作为主标题，
    // 复用原通知标题的字号/字重/视觉位置，回复内容最多两行、超出省略。
    const isReplyTitleOptimization = item.type === 'REPLY' && Boolean(displayReplyPreview)
    const titleContent = protectedReview ? '新帖子待审核' : isReplyTitleOptimization
      ? `${displayActorName ? `${displayActorName}：` : ''}${displayReplyPreview}`
      : item.title

    // 整卡可点击跳转；无跳转目标时仅标记已读。键盘可达。
    function handleCardActivate() {
      // 顺大师两类通知（普通被顺 / 神秘来信）统一走带「前往调查」的详情弹窗，
      // 卡片内的「打开神秘来信」智能入口仍然是一键直达信件。
      if (item.source==='personal' && readRewardNoticeLink(item.link)) void navigateToNotification(item)
      else if (shunRound || systemNotification) openSystemNotification(item)
      else if (target) void navigateToNotification(item, letterHref || target)
      else void markRead(item)
    }

    return (
      <div key={itemKey} id={`notification-${item.id}`} data-notification-key={itemKey} className="notification-feed-row relative">
        <article
          role={target ? 'link' : 'button'}
          tabIndex={0}
          data-fee-entry={item.source==='personal' && Boolean(readRewardNoticeLink(item.link)) || undefined}
          onClick={handleCardActivate}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              handleCardActivate()
            }
          }}
          className={`notification-list-item group min-w-0 transition ${
            isNotificationRead(item) ? 'is-read' : 'is-unread'
          } ${target || systemNotification ? 'cursor-pointer' : ''}`}
        >
          {/* 头像区 */}
          <div className="notification-avatar relative shrink-0">
            {systemLike ? (
              <span className="notification-avatar-shell grid h-8 w-8 shrink-0 place-items-center sm:h-9 sm:w-9">
                {siteLogoUrl ? (
                  <img src={publicImageVariantUrl(siteLogoUrl, 'thumb-sm') || siteLogoUrl} alt="私家E院" loading="lazy" decoding="async" className="h-full w-full object-contain" />
                ) : (
                  <span className="ecfc-brand-icon" aria-hidden>Ｅ</span>
                )}
              </span>
            ) : actorCardFriend ? (
              <button
                type="button"
                className="notification-avatar-shell grid h-8 w-8 shrink-0 place-items-center p-0 sm:h-9 sm:w-9"
                aria-label={`查看${item.actorName || '该用户'}的资料卡`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  void markRead(item)
                  actorProfileRequestRef.current?.controller.abort()
                  actorProfileRequestRef.current = null
                  const needsProfileLoad = !item.actorUnavailable && (!item.actorProfile || (item.actorProfile.relationshipStatus === 'NONE' && !item.actorProfile.quickRelation))
                  setSelectedActor({
                    key: itemKey,
                    item,
                    friend: actorCardFriend,
                    unavailable: item.actorUnavailable,
                    loading: needsProfileLoad,
                    error: null,
                  })
                  if (needsProfileLoad) void loadNotificationActorProfile(item, itemKey)
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <SafeAvatar src={item.actorAvatarUrl} name={item.actorName || item.title} uid={item.actorUid} className="h-full w-full rounded-full" textClassName="text-xs" />
              </button>
            ) : (
              <span className="notification-avatar-shell grid h-8 w-8 shrink-0 place-items-center sm:h-9 sm:w-9">
                <SafeAvatar src={item.actorAvatarUrl} name={item.actorName || item.title} uid={item.actorUid} className="h-full w-full rounded-full" textClassName="text-xs" />
              </span>
            )}
            {!systemLike && !isBirthday && category !== 'like' ? (
              <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border-2 border-white bg-sky-100 text-[10px] font-black text-brand-700">
                {typeIcon[category] || 'i'}
              </span>
            ) : null}
            {isUserReward ? <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border-2 border-white bg-emerald-100 text-[10px] font-black text-emerald-700">＋</span> : null}
          </div>

          <div className="notification-content min-w-0">
            <div className="notification-message">
            <h2 className={`notification-title mt-0.5 break-words ${titleClass} ${isReplyTitleOptimization ? 'line-clamp-2' : ''}`}>
              {unreadLabel ? <span className="notification-unread-dot" role="img" aria-label={unreadLabel} /> : null}
              {sourceLabel ? <span className="notification-source-label">{sourceLabel}</span> : hasDisplayLabel ? <span className="notification-source-label">{displayLabel}</span> : null}<span className="notification-title-text">{titleContent}</span>
            </h2>
            {isReplyNotification && displayReplyPreview && !isReplyTitleOptimization ? (
              <p className="notification-reply-preview mt-0.5 break-words text-xs font-bold leading-4 text-slate-600">
                {replyPreview && displayActorName ? <span className="font-black text-slate-700">{displayActorName}：</span> : null}
                {displayReplyPreview}
              </p>
            ) : !isReplyNotification && fallbackContent ? (
              <p className={`notification-summary mt-0.5 whitespace-pre-wrap break-words ${isUserReward || isTopicTaskReview ? '' : 'line-clamp-2'}`}>{fallbackContent}</p>
            ) : null}
            {item.activityTitle ? <p className="mt-1 text-xs font-black text-violet-700">活动：{item.activityTitle}</p> : null}
            {item.imageUrl ? <div className="mt-2 max-w-full" onClick={(event) => event.stopPropagation()}><ImageViewer src={item.imageUrl} alt={`${isGlobalPointsGrant ? '挂号费发放' : item.activityTitle || '活动'}通知图片`} imageClassName="max-h-40 w-full rounded-lg object-contain" buttonClassName="block max-w-full cursor-zoom-in overflow-hidden rounded-lg bg-slate-50 text-left" /></div> : null}
            </div>
            <div className="notification-meta">
              <div className="notification-meta-info">
              <time className="notification-time">{formatTime(protectedReview && item.postReviewUpdatedAt ? item.postReviewUpdatedAt : item.createdAt)}</time>
              {item.actorRole ? <span className="notification-source-label"><strong>{item.actorName || '私家E院'}</strong> {item.actorRole}</span> : null}
              </div>
              <div className="notification-right-actions">
              <div className="notification-card-heart">
                {/* 后端只会对可访问的点赞目标下发该字段，继续保留原有交互和权限控制。 */}{item.replyLikeTargetId ? (
                  <button
                    type="button"
                    disabled={commentLikePending.has(itemKey)}
                    aria-pressed={item.replyLikeState?.liked ?? false}
                    aria-label={item.replyLikeState?.liked ? '取消点赞' : '点赞'}
                    onClick={(event) => {
                      // 点赞不跳转详情，也不触发整卡已读/跳转。
                      event.preventDefault()
                      event.stopPropagation()
                      void toggleReplyLike(item)
                    }}
                    className={`notification-inline-action inline-flex items-center gap-1 rounded-sm text-[11px] font-bold ${commentLikePending.has(itemKey) ? 'cursor-not-allowed opacity-60' : ''}`}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill={item.replyLikeState?.liked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" width="13" height="13"><path d="M12 21 4 13C-2 7 6 1 12 7c6-6 14 0 8 6l-8 8Z" /></svg>
                  </button>
                ) : null}
              </div>
              <div className="notification-meta-actions">
              {smartEntry?.action === 'dock' ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  void markRead(item)
                  window.dispatchEvent(new Event('friend-dock:open'))
                }}
                className="notification-inline-action notification-smart-entry"
              >
                {smartEntry.label}
              </button>
            ) : smartEntry?.href ? (
              <Link
                href={smartEntry.href}
                onClick={(event) => {
                  event.stopPropagation()
                  openNotification(event, item)
                }}
                className="notification-inline-action notification-smart-entry"
              >
                {smartEntry.label}
              </Link>
            ) : null}
              {canDirectReply ? (
                  <button
                    type="button"
                    aria-expanded={replyingKey === itemKey}
                    onClick={(event) => {
                      event.stopPropagation()
                      // A successful reply marks this exact item read; opening never does.
                      setReplyingKey((current) => current === itemKey ? null : itemKey)
                    }}
                    className="notification-plain-action notification-paired-action notification-quick-reply"
                  >
                    直接回复
                  </button>
                ) : null}
              </div>
          <div className="notification-action-pair">
            {!isNotificationRead(item) ? (
              <button type="button" disabled={isUpdating} title="标记已读" aria-label="标记已读"
                className="notification-plain-action notification-paired-action notification-icon-action"
                onClick={(event) => {
                  event.stopPropagation()
                  void markRead(item)
                }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4 10-10"/></svg>
              </button>
            ) : <span aria-hidden="true" />}
            {!protectedReview ? (
              <button type="button" aria-label="清除这条通知" title="清除通知"
                className="notification-plain-action notification-paired-action notification-clear-action notification-icon-action"
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  setActionError('')
                  setClearConfirm({
                    title: '确认清除这条通知？',
                    description: '清除后，这条通知将从通知中心移除，此操作无法撤销。',
                    items: [item],
                  })
                }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/></svg>
              </button>
            ) : <span aria-hidden="true" />}
          </div>
              </div>
            </div>
          </div>
        </article>

        {item.replyDisabledReason ? <p className="notification-row-note">{item.replyDisabledReason}</p> : null}
        {replyingKey === itemKey && item.replyTarget && canDirectReply ? (
          <NotificationReplyComposer
            actorName={item.actorName}
            initialContent={replyDrafts[itemKey] || ''}
            maxLength={REPLY_MAX_LENGTH}
            rich={item.replyTarget.kind === 'post'}
            postId={item.replyTarget.kind==='post'?item.replyTarget.resourceId:undefined}
            parentId={item.replyTarget.kind==='post'?item.replyTarget.parentId:undefined}
            submitting={sendingReply === itemKey}
            disabled={sendingReply === itemKey}
            onDraftChange={(content) => setReplyDrafts((current) => ({ ...current, [itemKey]: content }))}
            onCancel={() => setReplyingKey(null)}
            onSubmit={(payload) => sendDirectReply(item, payload)}
          />
        ) : null}
        {replyStatus[itemKey] ? <p className={`notification-row-note ${replyStatus[itemKey] === '回复成功' ? 'text-emerald-600' : 'text-red-600'}`}>{replyStatus[itemKey]}</p> : null}
      </div>
    )
  }

  const rowRendererRef = useRef(renderNotification)
  rowRendererRef.current = renderNotification
  const renderStableRow = useCallback((item: UnifiedNotification) => rowRendererRef.current(item), [])

  return (
    <section className="notification-center">
      <header className="notification-header">
        <div className="notification-header-bar">
          <div className="notification-heading">
            <h1>通知中心</h1>
            <p className="notification-unread-total">未读通知 <span className="text-brand-700">{unreadCount === null ? (summaryAvailable ? '待同步' : '暂不可用') : unreadCount}</span>{unreadCount === null ? '' : ' 条'}</p>
          </div>
          <div className="notification-header-actions"><button
            type="button"
            onClick={markAllRead}
            disabled={isMarkingAllRead || isMarkingCategoryRead || unreadCount === null || unreadCount === 0}
            className="notification-header-action notification-header-primary"
          >
            {isMarkingAllRead ? '处理中…' : unreadCount === null ? '未读数暂不可用' : unreadCount === 0 ? '已全部读' : '全部已读'}
          </button>{activeCategory !== 'all' ? <button
            type="button"
            onClick={() => void markCurrentCategoryRead()}
            disabled={isMarkingAllRead || isMarkingCategoryRead || categoryCounts?.[activeCategory] === 0}
            className="notification-header-action"
          >
            {isMarkingCategoryRead ? '处理中…' : '此分类已读'}
          </button> : null}<button
            type="button"
            onClick={() => {
              setActionError('')
              setAllReadError('')
              setClearConfirm({
                title: '确认清除全部通知？',
                description: '清除全部普通通知，此操作无法撤销；待审核帖子通知会保留。',
                items: notifications,
                all: true,
              })
            }}
            disabled={isUpdating || isMarkingAllRead || isMarkingCategoryRead || pagination.total === 0}
            className="notification-header-action"
          >
            清除通知
          </button></div>
        </div>
        {replyAcknowledgement ? <p role="status" className="notification-reply-acknowledgement">{replyAcknowledgement}<button type="button" aria-label="关闭回复成功提示" onClick={() => setReplyAcknowledgement('')}>×</button></p> : null}
        {actionError ? <p className="mt-3 rounded-sm border border-red-100 bg-red-50 px-3 py-2 text-sm font-black text-red-600">{actionError}</p> : null}
        {allReadError ? <p className="mt-3 rounded-sm border border-red-100 bg-red-50 px-3 py-2 text-sm font-black text-red-600">{allReadError}</p> : null}
        {loadError ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm font-bold text-amber-800" role="alert">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void refreshNotifications()}
              className="min-h-9 rounded-lg bg-amber-800 px-3 text-xs font-black text-white"
            >
              重新加载
            </button>
          </div>
        ) : null}
      </header>

      <div className="notification-sticky-tools">
      <div ref={tabsRef} className="notification-category-tabs flat-tabs" aria-label="通知分类">
        {visibleCategories.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => selectCategory(category)}
            aria-current={activeCategory === category ? 'true' : undefined}
            className={`notification-category-tab transition ${
              activeCategory === category
                ? 'notification-category-selected'
                : ''
            }`}
          >
            {categoryLabels[category]} {displayCategoryCount(category)}
          </button>
        ))}
      </div>
        <button type="button" className="notification-dock-shortcut" aria-label="打开活跃症窗口"
          onClick={() => window.dispatchEvent(new Event('friend-dock:open'))}>
          <svg className="notification-dock-icon" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 4a4 4 0 0 1 0 8m4 9v-2a4 4 0 0 0-3-3.9"/><circle cx="10" cy="8" r="4"/></svg>
          <span className="notification-dock-label">活跃症</span>{dockUnread !== null && dockUnread > 0 ? <b>{dockUnread > 99 ? '99+' : dockUnread}</b> : null}
        </button>
      </div>

      <div className="notification-feed-list">
        {isSwitchingList ? (
          <p className="px-3 py-6 text-center text-sm text-slate-500" role="status">正在载入通知…</p>
        ) : (loadError || loadWarning) && filteredNotifications.length === 0 ? (
          <div className="rounded-[24px] border border-amber-200 bg-amber-50 p-8 text-center" role="alert">
            <p className="text-lg font-black text-amber-900">通知加载失败，请重试</p>
            <p className="mt-2 text-sm font-bold text-amber-800">通知数据暂时不可用，现有通知不会被删除。</p>
          </div>
        ) : filteredNotifications.length ? (
          filteredNotifications.map(item => {
            const key = notificationKey(item)
            return <MemoizedNoticeRow key={key} item={item} render={renderStableRow}
              updating={isUpdating} replying={replyingKey === key} sending={sendingReply}
              draft={replyDrafts[key] || ''} replyStatus={replyStatus[key] || ''}
              likePending={commentLikePending.has(key)} category={activeCategory} siteLogoUrl={siteLogoUrl} />
          })
        ) : (
          <div className="rounded-[24px] border border-sky-100 bg-white/82 p-10 text-center">
            <p className="text-lg font-black text-brand-950">暂无通知</p>
            <p className="mt-2 text-sm font-bold text-slate-500">新的回复、点赞、申请、反馈和医务部消息会出现在这里。</p>
          </div>
        )}
      </div>

      {!loadError && !(loadWarning && notifications.length === 0) && pagination.totalPages > 1 ? (
        <Pagination
          currentPage={pagination.page}
          totalPages={pagination.totalPages}
          onPageChange={goToPage}
          disabled={isUpdating}
          ariaLabel="通知分页"
        />
      ) : null}

      <div className="sr-only" aria-live="polite">未读通知 {unreadCount === null ? '暂不可用' : unreadCount}</div>
      {selectedSystemNotification ? (
        <SystemNotificationDialog
          notification={selectedSystemNotification}
          actionHref={safeInternalPathOrNull(selectedSystemNotification.link)}
          actions={shunNotificationActions(selectedSystemNotification)}
          closeLabel={shunRoundNotification(selectedSystemNotification) ? '关闭' : undefined}
          onClose={() => setSelectedSystemNotification(null)}
          onAction={() => {
            const target = safeInternalPathOrNull(selectedSystemNotification.link)
            if (!target) return
            setSelectedSystemNotification(null)
            router.push(target)
          }}
        />
      ) : null}
      {selectedActor ? <FriendProfileCard
        key={`${viewerId}:${selectedActor.friend.id}`}
        viewerId={viewerId}
        friend={selectedActor.friend}
        unavailableMessage={selectedActor.unavailable ? '该用户已不存在' : undefined}
        loading={selectedActor.loading}
        error={selectedActor.error}
        onRetry={() => void loadNotificationActorProfile(selectedActor.item, selectedActor.key)}
        onRelationshipChange={(status, relation) => {
          const targetId = selectedActor.friend.id
          const update = (friend: FriendDockUser): FriendDockUser => ({
            ...friend, relationshipStatus: status,
            quickRelation: relation ?? friend.quickRelation,
            requestId: status === 'INCOMING_PENDING' ? friend.requestId : null,
          })
          setSelectedActor(current => current?.friend.id === targetId ? { ...current, friend: update(current.friend) } : current)
          setNotifications(items => items.map(item => item.actorProfile?.id === targetId ? { ...item, actorProfile: update(item.actorProfile) } : item))
        }}
        onClose={closeActorProfile}
        onNavigate={closeActorProfile}
        onMessage={() => {
          const friend = selectedActor.friend
          closeActorProfile()
          window.dispatchEvent(new CustomEvent('friend-dock:open', { detail: { action: 'chat', friend } }))
        }}
      /> : null}
      <ConfirmDialog
        open={Boolean(clearConfirm)}
        title={clearConfirm?.title || ''}
        description={clearConfirm?.description}
        confirmLabel={clearConfirm?.all || (clearConfirm && clearConfirm.items.length > 1) ? '确认全部清除' : '确认清除'}
        loading={isClearing}
        onConfirm={() => void confirmClearNotifications()}
        onCancel={() => {
          if (!isClearing) setClearConfirm(null)
        }}
      />
    </section>
  )
}
