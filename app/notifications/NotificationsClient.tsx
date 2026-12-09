'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { notificationNavigationMemory as listMemory, notificationReadMemory } from '@/lib/notification-navigation-memory'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { SystemNotificationDialog } from '@/components/SystemNotificationDialog'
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
function getSmartEntry(item: UnifiedNotification): { label: string; href?: string; action?: 'dock' } | null {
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
  system: '系统',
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

function formatTime(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value)
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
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
const OPTIMISTIC_READ_STORAGE_KEY = 'notifications:optimistic-read'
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
  return items.filter((item) => item.source !== 'system' || !dismissed.has(item.id))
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
  const [pagination, setPagination] = useState(initialPagination)
  const unreadSummary = sharedSummary
  const visibleUnreadCount = notifications.filter((item) => !isNotificationRead(item)).length
  const unreadCount = summaryAvailable && unreadSummary.total >= visibleUnreadCount ? unreadSummary.total : null
  const initialVisibleCategory = initialCategory === 'review' && !canReview ? 'all' : initialCategory
  const parsedCategory = parseNotificationCategory(searchParams.get('category'))
  const activeCategory = parsedCategory === 'review' && !canReview ? 'all' : parsedCategory
  const [isSwitchingList, setIsSwitchingList] = useState(false)
  const lastVisitedPage = useRef(new Map<NotificationCategory, number>())
  const scrollByView = useRef(new Map<NotificationCategory, number>())
  const previousView = useRef<string | null>(null)
  const lastCategoryCounts = useRef<Record<NotificationCategory, number> | null>(null)
  const dirtyCategories = useRef(new Set<NotificationCategory>())
  const listSummaryRevision = useRef(0)
  const checkedMismatch = useRef<string | null>(null)
  const revalidateAfter = 15_000
  const [entryReadCandidate, setEntryReadCandidate] = useState<UnifiedNotification[] | null>(null)
  const [entryReadFailed, setEntryReadFailed] = useState(false)
  const entryReadStatus = useRef<'idle' | 'pending' | 'complete'>('idle')


  const [isUpdating, setIsUpdating] = useState(false)
  const [replyingKey, setReplyingKey] = useState<string | null>(null)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [replyStatus, setReplyStatus] = useState<Record<string, string>>({})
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

  const mergeServerNotifications = useCallback((serverNotifications: UnifiedNotification[], nextPagination?: NotificationPagination) => {
    const merged = filterDismissedSystemNotifications(viewerId, serverNotifications).map((item) => {
      const key = notificationKey(item)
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
    setNotifications(merged)
    if (nextPagination) setPagination(nextPagination)
  }, [viewerId])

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
          mergeServerNotifications(data.notifications, nextPagination)
          if (!data.degraded && nextPagination?.page === currentPage) {
            const confirmedRows = data.notifications
            setEntryReadCandidate((current) => current ?? confirmedRows)
          }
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
      // A stale App Router snapshot is refreshed before determining the entry batch.
      if (initialSnapshotAt !== undefined && Date.now() - initialSnapshotAt <= revalidateAfter) {
        setEntryReadCandidate((current) => current ?? initialNotifications)
      }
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

  useEffect(() => {
    const dismissed = readDismissedSystemIds(viewerId)
    if (!dismissed.size) return
    const hiddenUnread = notifications.filter((item) => item.source === 'system' && dismissed.has(item.id) && !isNotificationRead(item))
    setNotifications((current) => current.filter((item) => item.source !== 'system' || !dismissed.has(item.id)))
    if (!hiddenUnread.length) return
    updateSummary((current) => ({
      ...current,
      notifications: Math.max(0, current.notifications - hiddenUnread.length),
      system: Math.max(0, current.system - hiddenUnread.length),
      total: Math.max(0, current.total - hiddenUnread.length),
    }))
    void fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: hiddenUnread.map((item) => ({ id: item.id, source: 'system' })) }),
    }).then((response) => {
      if (response.ok) window.dispatchEvent(new Event('unread-summary:refresh'))
    })
    // The initial server list is the only input needed to reconcile legacy local dismissals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])


  const acknowledgeEntry = useCallback(async () => {
    if (!entryReadCandidate || entryReadStatus.current !== 'idle' || document.visibilityState !== 'visible') return
    const candidates = filterDismissedSystemNotifications(viewerId, entryReadCandidate)
      .filter((item) => !isNotificationRead(item)
        && !notificationReadMemory.get(viewerId, notificationKey(item))
        && !markingReadRef.current.has(notificationKey(item)))
      .slice(0, NOTIFICATION_LIST_PAGE_SIZE)
    if (!candidates.length) {
      entryReadStatus.current = 'complete'
      return
    }
    const keys = new Set(candidates.map(notificationKey))
    const receiptGeneration = notificationReadMemory.open(viewerId)
    for (const key of keys) markingReadRef.current.add(key)
    entryReadStatus.current = 'pending'
    setEntryReadFailed(false)
    try {
      const response = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'visible',
          viewerId,
          ids: candidates.map(({ source, id }) => ({ source, id })),
        }),
        keepalive: true,
      })
      const data = await response.json().catch(() => null) as {
        ok?: boolean
        receipts?: { id: string; source: 'personal' | 'system'; readAt: string }[]
      } | null
      if (!response.ok || !data?.ok || !Array.isArray(data.receipts)) throw new Error('notification entry write not confirmed')
      if (notificationReadMemory.generationFor(viewerId) !== receiptGeneration) return
      const receipts = new Map<string, Date>()
      for (const receipt of data.receipts) {
        const key = notificationKey(receipt)
        const readAt = new Date(receipt.readAt)
        if (!keys.has(key) || Number.isNaN(readAt.getTime())) continue
        receipts.set(key, readAt)
        notificationReadMemory.put(viewerId, receiptGeneration, key, readAt.toISOString())
      }
      entryReadStatus.current = 'complete'
      listMemory.invalidate(() => true)
      setNotifications((current) => current.map((row) => {
        const readAt = receipts.get(notificationKey(row))
        return readAt && !isNotificationRead(row) ? { ...row, isRead: true, read: true, readAt } : row
      }))
      // A fresh shared summary after the ACK preserves notices arriving during
      // the request and avoids subtracting IDs already read on another device.
      void refreshUnreadSummary()
    } catch {
      entryReadStatus.current = 'idle'
      setEntryReadFailed(true)
    } finally {
      for (const key of keys) markingReadRef.current.delete(key)
    }
  }, [entryReadCandidate, refreshUnreadSummary, viewerId])

  useEffect(() => {
    if (entryReadFailed) return
    const run = () => void acknowledgeEntry()
    run()
    document.addEventListener('visibilitychange', run)
    return () => document.removeEventListener('visibilitychange', run)
  }, [acknowledgeEntry, entryReadFailed])

  const categoryCounts = useMemo(() => summaryAvailable ? ({
    all: unreadSummary.total,
    reply: unreadSummary.replies,
    like: unreadSummary.likes,
    application: unreadSummary.friendRequests,
    feedback: unreadSummary.feedback,
    system: unreadSummary.system,
    review: unreadSummary.review,
  } satisfies Record<NotificationCategory, number>) : null, [summaryAvailable, unreadSummary])

  const displayCategoryCount = (category: NotificationCategory) => {
    const count = categoryCounts?.[category]
    if (count === undefined) return '—'
    const visible = notifications.filter((item) => (category === 'all' || item.category === category) && !isNotificationRead(item)).length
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
    () => (Object.keys(categoryLabels) as NotificationCategory[]).filter((category) => canReview || category !== 'review'),
    [canReview],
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
    if (document.visibilityState !== 'visible' || isSwitchingList) return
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
    if (needsSummarySync || unseenMismatch) void refreshNotifications()
  }, [activeCategory, categoryCounts, currentPage, isSwitchingList, notifications, pagination.total, pagination.totalPages, refreshNotifications, viewerId, viewKey])
  useEffect(() => {
    if (isSwitchingList) return
    const top = scrollByView.current.get(activeCategory) || 0
    if (!top) return
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top, behavior: 'auto' }))
    return () => window.cancelAnimationFrame(frame)
  }, [activeCategory, isSwitchingList, viewKey])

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
    if (isNotificationRead(item)) return true

    listMemory.invalidate(() => true)
    const matchesItem = (row: UnifiedNotification) => row.id === item.id && row.source === item.source
    const itemKey = notificationKey(item)
    // 同一条通知已读请求进行中时不重复发起（连点 / 双击只算一次）。
    if (markingReadRef.current.has(itemKey)) return true
    markingReadRef.current.add(itemKey)
    const receiptGeneration = notificationReadMemory.open(viewerId)
    const optimisticReadAt = new Date()
    optimisticReadRef.current.set(itemKey, optimisticReadAt)
    persistOptimisticRead(viewerId, itemKey, optimisticReadAt)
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
        body: JSON.stringify({ source: item.source }),
        // Keep the write alive when a card immediately navigates away.
        keepalive: true,
      })
      const data = await response.json().catch(() => null) as NotificationReadResponse | null
      if (!response.ok || data?.ok === false) {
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
      setNotifications((current) => current.map((row) => matchesItem(row)
        ? { ...row, isRead: true, read: true, readAt: safeReadAt }
        : row))
      // The list and badge are already updated locally. Reconcile the shared
      // summary in the background; do not delay navigation or trigger a router refresh.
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
    await markRead(item)
    if (!target) return false
    window.sessionStorage.setItem(notificationStorageKey('notifications:return-state', viewerId), JSON.stringify({
      category: activeCategory,
      scrollY: window.scrollY,
    }))
    router.push(target)
    return true
  }

  async function openNotification(event: MouseEvent<HTMLAnchorElement>, item: UnifiedNotification) {
    event.preventDefault()
    await navigateToNotification(item, shunLetterHref(item))
  }

  async function sendDirectReply(item: UnifiedNotification, payload: NotificationReplyPayload) {
    const key = `${item.source}:${item.id}`
    const target = item.replyTarget
    const content = payload.content.trim()
    const hasRichContent = Boolean(content || payload.imageUrls.length || payload.stickerId)
    if (!target || !hasRichContent || sendingReply) return

    const request = target.kind === 'post'
      ? {
          url: `/api/posts/${target.resourceId}/replies`,
          body: {
            content: payload.content,
            parentId: target.parentId,
            imageUrls: payload.imageUrls,
            mentions: payload.mentions,
            stickerId: payload.stickerId,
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
      if (!response.ok) throw new Error(data.message || '回复失败，请稍后重试')
      await markRead(item)
      setReplyDrafts((current) => ({ ...current, [key]: '' }))
      setReplyingKey(null)
      setReplyStatus((current) => ({ ...current, [key]: '回复成功' }))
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
    if (activeCategory === 'all' || categoryReadPending.current || isMarkingAllRead) return
    listMemory.invalidate(() => true)
    const category = activeCategory
    const view = searchParamsStringRef.current
    const knownUnreadKeys = new Set(notifications.filter((item) => item.category === category && !isNotificationRead(item)).map(notificationKey))
    categoryReadPending.current = true
    setIsMarkingCategoryRead(true)
    setAllReadError('')
    try {
      const response = await fetch('/api/notifications/read-all?category=' + encodeURIComponent(category), { method: 'POST' })
      if (!response.ok) throw new Error('read-category-failed')
      const readAt = new Date()
      // The response confirms the write. Remember just the rows that existed
      // before it, so a new notification is never optimistically marked read.
      knownUnreadKeys.forEach((key) => optimisticReadRef.current.set(key, readAt))
      setNotifications((current) => current.map((item) => knownUnreadKeys.has(notificationKey(item)) && !isNotificationRead(item)
        ? { ...item, isRead: true, read: true, readAt }
        : item))
      if (searchParamsStringRef.current === view) {
        notificationListRequestRef.current?.controller.abort()
        notificationListRequestRef.current = null
        notificationListRequestSequenceRef.current += 1
        void refreshNotifications()
      }
      await refreshUnreadSummary()
    } catch {
      setAllReadError('此分类暂时无法标记已读，请重试')
    } finally {
      categoryReadPending.current = false
      setIsMarkingCategoryRead(false)
    }
  }

  async function markAllRead() {
    // 防止连续点击产生多个请求（与单条已读、清除互不干扰）。
    if (isMarkingAllRead) return
    if (categoryReadPending.current) return
    listMemory.invalidate(() => true)
    const previousSummary = unreadSummary
    const previousNotifications = notifications
    const optimisticReadAt = new Date()
    const optimisticItems = notifications.filter((item) => !isNotificationRead(item))
    const zeroSummary: UnreadSummary = {
      notifications: 0,
      system: 0,
      replies: 0,
      likes: 0,
      wall: 0,
      feedbackReplies: 0,
      feedback: 0,
      friendRequests: 0,
      // Private-message unread state belongs to the conversation list and is
      // intentionally untouched by the notification-center "全部已读" action.
      directMessages: unreadSummary.directMessages,
      messages: unreadSummary.messages,
      review: 0,
      total: 0,
    }
    optimisticItems.forEach((item) => {
      const key = notificationKey(item)
      optimisticReadRef.current.set(key, optimisticReadAt)
      persistOptimisticRead(viewerId, key, optimisticReadAt)
    })
    // 乐观更新：先让列表与未读角标立即归零，不等服务端返回。
    setNotifications((current) => current.map((row) => ({
      ...row,
      isRead: true,
      read: true,
      readAt: row.readAt || optimisticReadAt,
    })))
    updateSummary(() => zeroSummary)
    setIsMarkingAllRead(true)
    setAllReadError('')
    try {
      // keepalive：即使用户立刻切走页面 / 关闭标签页，请求仍会被发出并完成，
      // 避免"点了没反应、回来还是未读"的问题。
      const response = await fetch('/api/notifications/read-all', {
        method: 'POST',
        keepalive: true,
      })
      if (!response.ok) {
        optimisticItems.forEach((item) => {
          const key = notificationKey(item)
          optimisticReadRef.current.delete(key)
          removePersistedOptimisticRead(viewerId, key)
        })
        setNotifications(previousNotifications)
        updateSummary(() => previousSummary)
        void refreshUnreadSummary()
        setAllReadError('操作失败，请重试')
        return
      }
      await refreshUnreadSummary()
    } catch {
      optimisticItems.forEach((item) => {
        const key = notificationKey(item)
        optimisticReadRef.current.delete(key)
        removePersistedOptimisticRead(viewerId, key)
      })
      setNotifications(previousNotifications)
      updateSummary(() => previousSummary)
      void refreshUnreadSummary()
      setAllReadError('操作失败，请重试')
    } finally {
      setIsMarkingAllRead(false)
    }
  }

  // 只负责真正的删除请求与本地状态更新；调用前必须经过 clearConfirm 二次确认。
  // 返回是否成功——失败时保留原列表与原未读数，并显示错误。
  async function clearNotifications(items: UnifiedNotification[], clearAll = false): Promise<boolean> {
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
      if (!response.ok) return false
      const data = await response.json().catch(() => null) as { systemIds?: unknown } | null
      const systemIds = Array.isArray(data?.systemIds)
        ? data.systemIds.filter((id): id is string => typeof id === 'string')
        : []
      rememberDismissedSystemIds(viewerId, systemIds)
      setNotifications([])
      setPagination((current) => ({ ...current, page: 1, total: 0, totalPages: 1 }))
      updateSummary((current) => ({
        ...current,
        notifications: 0,
        system: 0,
        replies: 0,
        likes: 0,
        wall: 0,
        feedbackReplies: 0,
        feedback: 0,
        friendRequests: 0,
        review: 0,
        total: 0,
      }))
      if (currentPage !== 1) router.replace(buildNotificationHref(1), { scroll: false })
      await refreshUnreadSummary()
      return true
    }

    const personalIds = items.filter((item) => item.source === 'personal').map((item) => item.id)
    if (personalIds.length) {
      const response = await fetch('/api/notifications', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: personalIds }),
      })
      if (!response.ok) return false
    }
    const systemIds = items.filter((item) => item.source === 'system').map((item) => item.id)
    if (systemIds.length) {
      const response = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: systemIds.map((id) => ({ id, source: 'system' })) }),
      })
      if (!response.ok) return false
      rememberDismissedSystemIds(viewerId, systemIds)
    }
    const keys = new Set(items.map((item) => `${item.source}:${item.id}`))
    setNotifications((current) => current.filter((item) => !keys.has(`${item.source}:${item.id}`)))
    // 删除未读通知时未读数同步减少（删除已读通知不影响），随后由服务端汇总校正。
    updateSummary((current) => decrementUnreadSummary(current, items))
    await refreshUnreadSummary()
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
    const fallbackContent = item.content?.trim() || null
    const displayReplyPreview = replyPreview || fallbackContent
    const canDirectReply = isReplyNotification && Boolean(item.replyTarget && !item.replyDisabledReason)
    const smartEntry = getSmartEntry(item)
    // 生日通知轻微视觉强调：浅色背景 + 左侧主题色边框（保持扁平简洁 Windows 风格）
    const emphasisClass = isBirthday && !isNotificationRead(item) ? 'border-l-4 border-l-sky-400 bg-sky-50/70' : ''
    const titleClass = isNotificationRead(item) ? 'font-bold text-slate-700' : 'font-black text-slate-950'
    // 生日通知分类文字显示为「今日」（仅前端展示，不动数据库枚举）
    const displayLabel = (isBirthday ? '今日' : item.typeLabel)?.trim() || null
    const hasDisplayLabel = Boolean(displayLabel?.trim())
    const unreadLabel = isNotificationRead(item) ? null : '未读'
    const displayActorName = item.actorName?.trim() || null
    // 来源标签：基于真实 replySourceKind（不靠文案猜测），与「未读」并列但视觉独立。
    const sourceLabel = getReplySourceLabel(item.replySourceKind)
    // 回复通知标题优化：移除固定标题（如「你的帖子有新回复」），直接用「用户名：回复内容」作为主标题，
    // 复用原通知标题的字号/字重/视觉位置，回复内容最多两行、超出省略。
    const isReplyTitleOptimization = item.type === 'REPLY' && Boolean(displayReplyPreview)
    const titleContent = isReplyTitleOptimization
      ? `${displayActorName ? `${displayActorName}：` : ''}${displayReplyPreview}`
      : item.title

    // 整卡可点击跳转；无跳转目标时仅标记已读。键盘可达。
    function handleCardActivate() {
      // 顺大师两类通知（普通被顺 / 神秘来信）统一走带「前往调查」的详情弹窗，
      // 卡片内的「打开神秘来信」智能入口仍然是一键直达信件。
      if (shunRound || systemNotification) openSystemNotification(item)
      else if (target) void navigateToNotification(item, letterHref || target)
      else void markRead(item)
    }

    return (
      <div key={itemKey} id={`notification-${item.id}`} className="notification-feed-row relative scroll-mt-20">
        <article
          role={target ? 'link' : 'button'}
          tabIndex={0}
          onClick={handleCardActivate}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              handleCardActivate()
            }
          }}
          className={`notification-list-item group flex min-w-0 gap-2 rounded-sm border p-2.5 transition sm:gap-2.5 sm:p-3 ${
            isNotificationRead(item) ? 'is-read' : 'is-unread'
          } ${emphasisClass} ${target || systemNotification ? 'cursor-pointer' : ''}`}
        >
          {/* 头像区 */}
          <div className="relative shrink-0">
            {systemLike ? (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-slate-50 p-1 ring-1 ring-slate-200 sm:h-9 sm:w-9">
                {siteLogoUrl ? (
                  <img src={publicImageVariantUrl(siteLogoUrl, 'thumb-sm') || siteLogoUrl} alt="私家E院" className="h-full w-full object-contain" />
                ) : (
                  <span className="ecfc-brand-icon" aria-hidden>Ｅ</span>
                )}
              </span>
            ) : actorCardFriend ? (
              <button
                type="button"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-950 p-0 text-xs font-black text-white sm:h-9 sm:w-9"
                aria-label={`查看${item.actorName || '该用户'}的资料卡`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  void markRead(item)
                  actorProfileRequestRef.current?.controller.abort()
                  actorProfileRequestRef.current = null
                  const needsProfileLoad = !item.actorProfile && !item.actorUnavailable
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
                <SafeAvatar src={item.actorAvatarUrl} name={item.actorName || item.title} uid={item.actorUid} className="h-full w-full" textClassName="text-xs" />
              </button>
            ) : (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-950 text-xs font-black text-white sm:h-9 sm:w-9">
                <SafeAvatar src={item.actorAvatarUrl} name={item.actorName || item.title} uid={item.actorUid} className="h-full w-full" textClassName="text-xs" />
              </span>
            )}
            {!systemLike && !isBirthday ? (
              <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border-2 border-white bg-sky-100 text-[10px] font-black text-brand-700">
                {typeIcon[category] || 'i'}
              </span>
            ) : null}
            {isUserReward ? <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border-2 border-white bg-emerald-100 text-[10px] font-black text-emerald-700">＋</span> : null}
          </div>

          {/* 内容区：标题 + 正文 + 智能入口 */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-1.5">
              {hasDisplayLabel ? <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-black text-brand-700 ring-1 ring-sky-100">{displayLabel}</span> : null}
              {/* 来源标签：与「未读」并列展示，但用中性描边样式与阅读状态（实心天蓝）明确区分，避免混淆通知来源与已读状态。 */}
              {sourceLabel ? <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-black text-slate-500 ring-1 ring-slate-200">{sourceLabel}</span> : null}
              {unreadLabel ? <span className="rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-black text-white">{unreadLabel}</span> : null}
              <div className="notification-card-heart">
                {item.replyLikeTargetId ? (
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
                    className={`inline-flex min-h-8 items-center gap-1 rounded-sm border px-2.5 py-1 text-[11px] font-black ${
                      item.replyLikeState?.liked
                        ? 'border-rose-200 bg-rose-50 text-rose-600'
                        : 'border-sky-100 bg-white text-brand-700 hover:bg-sky-50'
                    } ${commentLikePending.has(itemKey) ? 'cursor-not-allowed opacity-60' : ''}`}
                  >
                    <span aria-hidden>♥</span>
                    <span>{item.replyLikeState?.likeCount ?? 0}</span>
                  </button>
                ) : null}
              </div>
            </div>
            {item.actorRole ? <p className="flex items-center gap-2 text-xs text-slate-500"><strong>{item.actorName || '私家E院'}</strong><span>{item.actorRole}</span></p> : null}
            <h2 className={`notification-title mt-0.5 break-words text-sm sm:text-base ${titleClass} ${isReplyTitleOptimization ? 'line-clamp-2' : ''}`}>{titleContent}</h2>
            {isReplyNotification && displayReplyPreview && !isReplyTitleOptimization ? (
              <p className="notification-reply-preview mt-0.5 break-words text-xs font-bold leading-4 text-slate-600">
                {replyPreview && displayActorName ? <span className="font-black text-slate-700">{displayActorName}：</span> : null}
                {displayReplyPreview}
              </p>
            ) : !isReplyNotification && fallbackContent ? (
              <p className={`mt-0.5 whitespace-pre-wrap break-words text-xs font-bold leading-4 text-slate-600 ${isUserReward || isTopicTaskReview ? '' : 'line-clamp-2'}`}>{fallbackContent}</p>
            ) : null}
            {item.activityTitle ? <p className="mt-1 text-xs font-black text-violet-700">活动：{item.activityTitle}</p> : null}
            {item.imageUrl ? <div className="mt-2 max-w-full" onClick={(event) => event.stopPropagation()}><ImageViewer src={item.imageUrl} alt={`${isGlobalPointsGrant ? '挂号费发放' : item.activityTitle || '活动'}通知图片`} imageClassName="max-h-40 w-full rounded-lg object-contain" buttonClassName="block max-w-full cursor-zoom-in overflow-hidden rounded-lg bg-slate-50 text-left" /></div> : null}

            {/* 智能入口：不同通知提供不同快捷入口（账号安全→去设置、资料→编辑资料、审核→查看帖子、互动→查看互动） */}
            {smartEntry?.action === 'dock' ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  void markRead(item)
                  window.dispatchEvent(new Event('friend-dock:open'))
                }}
                className="mt-1 inline-flex w-fit items-center gap-1 rounded-sm bg-sky-50 px-2.5 py-1 text-[11px] font-black text-brand-700 ring-1 ring-sky-100 hover:bg-sky-100"
              >
                {smartEntry.label} →
              </button>
            ) : smartEntry?.href ? (
              <Link
                href={smartEntry.href}
                onClick={(event) => {
                  event.stopPropagation()
                  openNotification(event, item)
                }}
                className="mt-1 inline-flex w-fit items-center gap-1 rounded-sm bg-sky-50 px-2.5 py-1 text-[11px] font-black text-brand-700 ring-1 ring-sky-100 hover:bg-sky-100"
              >
                {smartEntry.label} →
              </Link>
            ) : null}

            {/* 时间区（固定内容区底部）+ 操作按钮（流式排布，移动端自动换行，无横向滚动） */}
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 pt-1">
              <time className="text-[11px] font-bold text-slate-400">{formatTime(item.createdAt)}</time>
              <div className="flex flex-wrap items-center gap-1">
                {/* 回复类通知的快捷点赞：仅当 replyLikeTargetId 真实可访问时才展示按钮。
                    后端只会对可访问的点赞目标下发该字段，无效/已删除/不可访问时其为 null，按钮自动隐藏（需求三⑥）。
                    覆盖帖子回复、评论回复、留言墙三类，由 toggleReplyLike 按 replySourceKind 路由到各自端点。 */}
                {canDirectReply ? (
                  <button
                    type="button"
                    aria-expanded={replyingKey === itemKey}
                    onClick={(event) => {
                      event.stopPropagation()
                      setReplyingKey((current) => current === itemKey ? null : itemKey)
                    }}
                    className="notification-plain-action notification-paired-action notification-quick-reply"
                  >
                    直接回复
                  </button>
                ) : null}
                <div className="notification-action-pair">
                  {!isNotificationRead(item) ? (
                    <button type="button" disabled={isUpdating}
                      className="notification-plain-action notification-paired-action"
                      onClick={(event) => {
                        event.stopPropagation()
                        void markRead(item)
                      }}>
                      已读
                    </button>
                  ) : <span aria-hidden="true" />}
                  <button type="button" aria-label="清除这条通知"
                    className="notification-plain-action notification-paired-action notification-clear-action"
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
                    清除
                  </button>
                </div>
              </div>
            </div>
          </div>
        </article>

        {item.replyDisabledReason ? <p className="mt-2 rounded-sm border border-sky-100 bg-white px-4 py-3 text-sm font-black text-slate-500">{item.replyDisabledReason}</p> : null}
        {replyingKey === itemKey && item.replyTarget && canDirectReply ? (
          <NotificationReplyComposer
            actorName={item.actorName}
            initialContent={replyDrafts[itemKey] || ''}
            maxLength={REPLY_MAX_LENGTH}
            rich={item.replyTarget.kind === 'post'}
            submitting={sendingReply === itemKey}
            disabled={sendingReply === itemKey}
            onDraftChange={(content) => setReplyDrafts((current) => ({ ...current, [itemKey]: content }))}
            onCancel={() => setReplyingKey(null)}
            onSubmit={(payload) => sendDirectReply(item, payload)}
          />
        ) : null}
        {replyStatus[itemKey] ? <p className={`mt-2 px-1 py-2 text-sm font-black ${replyStatus[itemKey] === '回复成功' ? 'text-emerald-600' : 'text-red-600'}`}>{replyStatus[itemKey]}</p> : null}
      </div>
    )
  }

  return (
    <section className="notification-center space-y-3">
      <div className="rounded-[28px] border border-sky-100 bg-white/78 px-5 py-4 shadow-sm shadow-sky-900/5 sm:px-7 sm:py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-brand-950 sm:text-3xl">通知中心</h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">未读通知 <span className="text-brand-700">{unreadCount === null ? (summaryAvailable ? '待同步' : '暂不可用') : unreadCount}</span>{unreadCount === null ? '' : ' 条'}</p>
            {entryReadFailed ? <button type="button" onClick={() => void acknowledgeEntry()} className="mt-1 text-sm text-brand-700">同步已读失败，点击重试</button> : null}
          </div>
          <div className="flex flex-wrap gap-2"><button
            type="button"
            onClick={markAllRead}
            disabled={isMarkingAllRead || isMarkingCategoryRead || unreadCount === null || unreadCount === 0}
            className="inline-flex h-10 items-center justify-center rounded-xl bg-brand-950 px-4 text-sm font-bold text-white disabled:opacity-50"
          >
            {isMarkingAllRead ? '处理中…' : unreadCount === null ? '未读数暂不可用' : unreadCount === 0 ? '已全部读' : '全部已读'}
          </button>{activeCategory !== 'all' ? <button
            type="button"
            onClick={() => void markCurrentCategoryRead()}
            disabled={isMarkingAllRead || isMarkingCategoryRead || categoryCounts?.[activeCategory] === 0}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-sky-100 bg-white px-4 text-sm font-bold text-slate-600 disabled:opacity-50"
          >
            {isMarkingCategoryRead ? '处理中…' : '此分类已读'}
          </button> : null}<button
            type="button"
            onClick={() => {
              setActionError('')
              setAllReadError('')
              setClearConfirm({
                title: '确认清除全部通知？',
                description: '全部通知将从通知中心移除，此操作无法撤销。',
                items: notifications,
                all: true,
              })
            }}
            disabled={isUpdating || isMarkingAllRead || isMarkingCategoryRead || pagination.total === 0}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-sky-100 bg-white px-4 text-sm font-bold text-slate-600 disabled:opacity-50"
          >
            清除通知
          </button></div>
        </div>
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
      </div>

      <div className="notification-category-tabs flat-tabs border-b border-sky-100">
        {visibleCategories.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => selectCategory(category)}
            className={`notification-category-tab rounded-none border-b-2 px-4 py-2 text-sm font-black transition ${
              activeCategory === category
                ? 'border-brand-700 text-brand-700'
                : 'border-transparent text-slate-500 hover:bg-sky-50'
            }`}
          >
            {categoryLabels[category]} {displayCategoryCount(category)}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {isSwitchingList ? (
          <p className="px-3 py-6 text-center text-sm text-slate-500" role="status">正在载入通知…</p>
        ) : (loadError || loadWarning) && filteredNotifications.length === 0 ? (
          <div className="rounded-[24px] border border-amber-200 bg-amber-50 p-8 text-center" role="alert">
            <p className="text-lg font-black text-amber-900">通知加载失败，请重试</p>
            <p className="mt-2 text-sm font-bold text-amber-800">通知数据暂时不可用，现有通知不会被删除。</p>
          </div>
        ) : filteredNotifications.length ? (
          filteredNotifications.map(renderNotification)
        ) : (
          <div className="rounded-[24px] border border-sky-100 bg-white/82 p-10 text-center">
            <p className="text-lg font-black text-brand-950">暂无通知</p>
            <p className="mt-2 text-sm font-bold text-slate-500">新的回复、点赞、申请、反馈和系统消息会出现在这里。</p>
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
        key={selectedActor.friend.id}
        friend={selectedActor.friend}
        unavailableMessage={selectedActor.unavailable ? '该用户已不存在' : undefined}
        loading={selectedActor.loading}
        error={selectedActor.error}
        onRetry={() => void loadNotificationActorProfile(selectedActor.item, selectedActor.key)}
        showMessage={selectedActor.friend.relationshipStatus === 'FRIEND'}
        onRelationshipChange={(status) => setSelectedActor((current) => current ? {
          ...current,
          friend: {
            ...current.friend,
            relationshipStatus: status,
            requestId: status === 'INCOMING_PENDING' ? current.friend.requestId : null,
          },
        } : current)}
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
