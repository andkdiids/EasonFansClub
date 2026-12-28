'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { DeleteReplyButton, type DeleteCommentResult } from '@/components/DeleteCommentButton'
import { redirectToLoginAfterConfirmedSessionInvalid } from '@/lib/client-auth'
import { IpRegionLabel } from '@/components/IpRegionLabel'
import { ImageViewer } from '@/components/ImageViewer'
import { LikeAvatars, type LikeAvatarUser } from '@/components/LikeAvatars'
import { MentionText, type ReplyMentionView } from '@/components/MentionText'
import { VoiceCommentPlayer,parseVoiceComment,type VoiceCommentView } from '@/components/VoiceCommentPlayer'
import { ReplyForm } from '@/components/ReplyForm'
import { PostReplyBottomSheet } from '@/components/PostReplyBottomSheet'
import { SafeAvatar } from '@/components/SafeAvatar'
import { PostProfileAvatar } from '@/components/PostProfileAvatar'
import { getPostProfileReturn, restoredPostProfileThreads } from '@/lib/post-profile-return'
import { formatDate } from '@/lib/format'
import { profileImageUrl } from '@/lib/images'
import { toPublicMediaUrl } from '@/lib/media-url'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { contentImageSrc, splitContentImages } from '@/lib/content-images'
import {
  canPinPostReply,
  shouldScrollToPostRepliesTop,
  splitViewerPostReplyRoots,
  type PostReplyDirection,
  type PostReplyNavigationReason,
  type PostReplyPagination,
  type PostReplySort,
} from '@/lib/post-replies'
import { Pagination } from '@/components/ui/Pagination'
import { UserDisplayName } from '@/components/UserDisplayName'
import type { EquippedBadgeView } from '@/lib/badge-types'
import { ReviewConfirmDialog, type ReviewConfirmAction } from '@/components/activities/ReviewConfirmDialog'
import { TopicActivityPlatformSubmissionCard } from '@/components/activities/TopicActivityPlatformSubmissionCard'
import type { TopicActivityV2TaskAsset, TopicActivityV2TaskSubmission } from '@/components/activities/topic-activity-v2-types'
import { SingleCommentConfirmDialog } from '@/components/activities/SingleCommentConfirmDialog'
import { parseTopicCommentEligibility, topicCommentBlockMessage, type TopicCommentEligibility } from '@/lib/topic-comment-ui'
import { canShowTopicActivityCommentReviewActions, isReviewableTopicActivitySubmission } from '@/lib/topic-activity-comment-platform'
import { matchesTopicReviewFilter, topicReviewCountForFilter, type TopicReviewCounts } from '@/lib/topic-review-filter'
import {
  clearPostReplyDrafts,
  getPostReplyDraftKey,
  readPostReplyDrafts,
  writePostReplyDraft,
} from '@/lib/post-reply-drafts'

type TopicSubmissionStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'
type ReplyItem = {
  id: string
  content: string
  parentId: string | null
  floorNumber: number | null
  likeCount: number
  isPinned: boolean
  liked: boolean
  likers?: LikeAvatarUser[]
  createdAt: Date | string
  ipRegion?: string | null
  stickerId?: string | null
  voice?:VoiceCommentView|null
  stickerUrl?: string | null
  mentions: ReplyMentionView[]
  topicActivitySubmission?: TopicActivityV2TaskSubmission & { alreadyCounted: boolean; formSubmissionCount?: number; canViewPrivate?: boolean }
  author: {
    id: string
    uid: number
    nickname: string
    level: number
    equippedBadges?: EquippedBadgeView[]
    avatarUrl?: string | null
    profile?: { displayName: string | null; avatarUrl: string | null } | null
    equippedBadge?: EquippedBadgeView | null
  }
}

const unavailableAuthor: ReplyItem['author'] = {
  id: '',
  uid: 0,
  nickname: '已注销用户',
  level: 0,
  avatarUrl: null,
  profile: null,
}

function normalizeReply(value: unknown): ReplyItem | null {
  if (!value || typeof value !== 'object') return null
  const reply = value as Partial<ReplyItem>
  if (typeof reply.id !== 'string' || typeof reply.content !== 'string') return null
  const sourceAuthor = reply.author && typeof reply.author === 'object' ? reply.author : unavailableAuthor
  const rawSubmission = reply.topicActivitySubmission && typeof reply.topicActivitySubmission === 'object' ? reply.topicActivitySubmission as Record<string, unknown> : null
  const rewardSnapshotRaw = rawSubmission?.rewardSnapshotSafe && typeof rawSubmission.rewardSnapshotSafe === 'object' ? rawSubmission.rewardSnapshotSafe as Record<string, unknown> : null
  const rawAssets = Array.isArray(rawSubmission?.taskAssets) ? rawSubmission.taskAssets : []
  const taskAssets: TopicActivityV2TaskAsset[] = rawAssets.flatMap((asset) => {
    if (!asset || typeof asset !== 'object') return []
    const source = asset as Record<string, unknown>
    if (typeof source.assetId !== 'string') return []
    return [{
      assetId: source.assetId,
      previewAccessUrl: typeof source.previewAccessUrl === 'string' ? source.previewAccessUrl : null,
      thumbnailAccessUrl: typeof source.thumbnailAccessUrl === 'string' ? source.thumbnailAccessUrl : null,
      originalDownloadUrl: typeof source.originalDownloadUrl === 'string' ? source.originalDownloadUrl : null,
      url: typeof source.url === 'string' ? source.url : null,
      thumbnailUrl: typeof source.thumbnailUrl === 'string' ? source.thumbnailUrl : null,
      mimeType: typeof source.mimeType === 'string' ? source.mimeType : null,
      width: typeof source.width === 'number' ? source.width : null,
      height: typeof source.height === 'number' ? source.height : null,
      size: typeof source.size === 'number' ? source.size : null,
    }]
  })
  const topicActivitySubmission = rawSubmission && typeof rawSubmission.id === 'string' && (rawSubmission.status === 'PENDING' || rawSubmission.status === 'APPROVED' || rawSubmission.status === 'REJECTED' || rawSubmission.status === 'WITHDRAWN')
    ? {
        id: rawSubmission.id,
        status: rawSubmission.status as TopicSubmissionStatus,
        rejectReason: typeof rawSubmission.rejectReason === 'string' ? rawSubmission.rejectReason : null,
        alreadyCounted: Boolean(rawSubmission.alreadyCounted),
        formSubmissionCount: typeof rawSubmission.formSubmissionCount === 'number' ? rawSubmission.formSubmissionCount : undefined,
        rewardEntryId: typeof rawSubmission.rewardEntryId === 'string' ? rawSubmission.rewardEntryId : null,
        rewardSnapshotSafe: rewardSnapshotRaw ? {
          platformName: typeof rewardSnapshotRaw.platformName === 'string' ? rewardSnapshotRaw.platformName : null,
          title: typeof rewardSnapshotRaw.title === 'string' ? rewardSnapshotRaw.title : null,
          points: typeof rewardSnapshotRaw.points === 'number' ? rewardSnapshotRaw.points : null,
          instructions: typeof rewardSnapshotRaw.instructions === 'string' ? rewardSnapshotRaw.instructions : null,
        } : null,
        taskAssets,
        granted: Boolean(rawSubmission.granted),
        canViewPrivate: typeof rawSubmission.canViewPrivate === 'boolean' ? rawSubmission.canViewPrivate : undefined,
      } : undefined
  return {
    id: reply.id,
    content: reply.content,
    voice:parseVoiceComment(reply.voice),
    parentId: typeof reply.parentId === 'string' ? reply.parentId : null,
    floorNumber: typeof reply.floorNumber === 'number' && Number.isInteger(reply.floorNumber) && reply.floorNumber > 0 ? reply.floorNumber : null,
    likeCount: Number(reply.likeCount) || 0,
    isPinned: Boolean(reply.isPinned),
    liked: Boolean(reply.liked),
    likers: Array.isArray(reply.likers) ? reply.likers : [],
    createdAt: typeof reply.createdAt === 'string' || reply.createdAt instanceof Date ? reply.createdAt : new Date().toISOString(),
    ipRegion: typeof reply.ipRegion === 'string' ? reply.ipRegion : null,
    stickerId: typeof reply.stickerId === 'string' ? reply.stickerId : null,
    stickerUrl: typeof reply.stickerUrl === 'string' ? toPublicMediaUrl(reply.stickerUrl) : null,
    mentions: Array.isArray(reply.mentions) ? reply.mentions : [],
    topicActivitySubmission,
    author: {
      ...unavailableAuthor,
      ...sourceAuthor,
      nickname: sourceAuthor.nickname?.trim() || '已注销用户',
      level: Number(sourceAuthor.level) || 0,
      profile: sourceAuthor.profile || null,
    },
  }
}

function buildReplyTree(replies: ReplyItem[]) {
  const byParent = new Map<string | null, ReplyItem[]>()
  const ids = new Set(replies.map((reply) => reply.id))
  replies.forEach((reply) => {
    const key = reply.parentId && ids.has(reply.parentId) && reply.parentId !== reply.id ? reply.parentId : null
    byParent.set(key, [...(byParent.get(key) || []), reply])
  })
  return byParent
}

function buildReplyMap(replies: ReplyItem[]) {
  return new Map(replies.map((reply) => [reply.id, reply]))
}

export function PostRepliesSection({
  postId,
  initialReplies,
  initialMyReplies,
  initialReplyCount,
  currentUserId,
  canInteract = true,
  canManageReplies,
  postAuthorId,
  focusId,
  sort,
  direction,
  pagination,
  hotReplyIds,
  commentsLoadError,
  topicActivityId,
  topicActivityV2Enabled = false,
  canReviewTopicActivity = false,
  topicReviewFilter = 'ALL',
  initialTopicReviewCounts = null,
  topicAllowImageAttachments = true,
  topicPlatformTabs = [],
  wrapTopicPlatformTabs = false,
  topicCommentTab = 'ALL',
  topicPlatformFilter,
  hideMobileComposer = false,
}: Readonly<{
  postId: string
  initialReplies: ReplyItem[]
  initialMyReplies?: ReplyItem[]
  initialReplyCount: number
  currentUserId?: string
  canInteract?: boolean
  canManageReplies?: boolean
  postAuthorId: string
  focusId?: string
  sort: PostReplySort
  direction: PostReplyDirection
  pagination: PostReplyPagination
  hotReplyIds?: string[]
  commentsLoadError?: boolean
  topicActivityId?: string
  topicActivityV2Enabled?: boolean
  canReviewTopicActivity?: boolean
  topicReviewFilter?: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'
  initialTopicReviewCounts?: TopicReviewCounts | null
  topicAllowImageAttachments?: boolean
  wrapTopicPlatformTabs?: boolean
  topicPlatformTabs?: Array<{ platformKey: string; platformName: string }>
  topicCommentTab?: 'ALL' | 'DISCUSSION' | 'PLATFORM'
  topicPlatformFilter?: string
  /**
   * Post detail on mobile: the bottom action bar already opens the same
   * composer, so the duplicate box under the article is not rendered at all.
   */
  hideMobileComposer?: boolean
}>) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [replies, setReplies] = useState(() => initialReplies.map(normalizeReply).filter((reply): reply is ReplyItem => Boolean(reply)))
  const [myReplies, setMyReplies] = useState(() => (initialMyReplies || []).map(normalizeReply).filter((reply): reply is ReplyItem => Boolean(reply)))
  const [replyCount, setReplyCount] = useState(() => Math.max(initialReplyCount, 0))
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [draftsLoadedFor, setDraftsLoadedFor] = useState<string | null>(null)
  const [mobileReplySheetOpen, setMobileReplySheetOpen] = useState(false)
  const [pinningReplyId, setPinningReplyId] = useState<string | null>(null)
  const [reviewingSubmissionId, setReviewingSubmissionId] = useState<string | null>(null)
  const [reviewDialog, setReviewDialog] = useState<{ reply: ReplyItem; action: ReviewConfirmAction } | null>(null)
  const [reviewRejectReason, setReviewRejectReason] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [reviewLoading, setReviewLoading] = useState(false)
  const reviewLoadingRef = useRef(false)
  const [topicReviewCounts, setTopicReviewCounts] = useState(initialTopicReviewCounts)
  const [topicReviewSyncError, setTopicReviewSyncError] = useState('')
  const reviewSyncRequestRef = useRef(0)
  const [viewPagination, setViewPagination] = useState(pagination)
  const [topicEligibility, setTopicEligibility] = useState<TopicCommentEligibility | null>(null)
  const [topicEligibilityLoading, setTopicEligibilityLoading] = useState(Boolean(topicActivityId && currentUserId && canInteract))
  const [topicEligibilityError, setTopicEligibilityError] = useState('')
  const topicEligibilityKey = topicActivityId && currentUserId && canInteract
    ? `${postId}:${topicActivityId}:${currentUserId}`
    : ''
  const [topicEligibilityLoadedKey, setTopicEligibilityLoadedKey] = useState('')
  const topicEligibilityRequestRef = useRef(0)
  const [singleCommentConfirmOpen, setSingleCommentConfirmOpen] = useState(false)
  const singleCommentDecisionRef = useRef<((allowed: boolean) => void) | null>(null)
  const activeReplyId = replyTo?.id
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>(()=>restoredPostProfileThreads(postId))
  const commentsTopRef = useRef<HTMLDivElement | null>(null)
  const navigationReasonRef = useRef<PostReplyNavigationReason>(null)
  const focusScrollKeyRef = useRef<string | null>(null)
  const previousCommentViewRef = useRef({ page: pagination.page, sort, direction })
  const replyDraftKey = useCallback((target: { id: string; name: string } | null) => getPostReplyDraftKey(
    postId,
    target ? { targetType: 'COMMENT', targetId: target.id } : { targetType: 'POST', targetId: postId },
  ), [postId])
  const updateReplyDraft = useCallback((key: string, content: string) => {
    setReplyDrafts((current) => {
      if (!content.trim()) {
        if (!(key in current)) return current
        const next = { ...current }
        delete next[key]
        return next
      }
      if (current[key] === content) return current
      return { ...current, [key]: content }
    })
    writePostReplyDraft(key, content)
  }, [])
  const clearReplyDraft = useCallback((key: string) => {
    setReplyDrafts((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    writePostReplyDraft(key, '')
  }, [])
  const closeMobileReplySheet = useCallback(() => {
    setMobileReplySheetOpen(false)
    setReplyTo(null)
  }, [])
  const loadTopicEligibility = useCallback(async () => {
    if (!topicActivityId || !currentUserId || !canInteract) {
      setTopicEligibility(null)
      setTopicEligibilityError('')
      setTopicEligibilityLoading(false)
      setTopicEligibilityLoadedKey('')
      return
    }
    const requestId = ++topicEligibilityRequestRef.current
    setTopicEligibilityLoading(true)
    setTopicEligibilityError('')
    setTopicEligibilityLoadedKey('')
    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/replies`, { credentials: 'same-origin', cache: 'no-store' })
      const data = await response.json().catch(() => null)
      const parsed = response.ok ? parseTopicCommentEligibility(data) : null
      if (!parsed) throw new Error(response.ok ? '评论资格信息暂时无法加载' : data?.message || '评论资格信息暂时无法加载')
      if (requestId !== topicEligibilityRequestRef.current) return
      setTopicEligibility(parsed.eligibility)
      setTopicEligibilityLoadedKey(topicEligibilityKey)
    } catch (error) {
      if (requestId !== topicEligibilityRequestRef.current) return
      setTopicEligibility(null)
      setTopicEligibilityError(error instanceof Error ? error.message : '评论资格信息暂时无法加载')
    } finally {
      if (requestId === topicEligibilityRequestRef.current) setTopicEligibilityLoading(false)
    }
  }, [canInteract, currentUserId, postId, topicActivityId, topicEligibilityKey])

  useEffect(() => {
    if (!topicActivityId || !currentUserId || !canInteract) {
      setTopicEligibility(null)
      setTopicEligibilityError('')
      setTopicEligibilityLoading(false)
      setTopicEligibilityLoadedKey('')
      return
    }
    void loadTopicEligibility()
    const refreshForActivity = (event?: Event) => {
      const detail = (event as CustomEvent<{ activityId?: string }> | undefined)?.detail
      if (detail?.activityId && detail.activityId !== topicActivityId) return
      void loadTopicEligibility()
    }
    window.addEventListener('focus', refreshForActivity)
    window.addEventListener('pageshow', refreshForActivity)
    window.addEventListener('ecfc:topic-activity-form-submitted', refreshForActivity)
    window.addEventListener('ecfc:topic-activity-admin-replied', refreshForActivity)
    window.addEventListener('ecfc:topic-activity-form-replied', refreshForActivity)
    return () => {
      window.removeEventListener('focus', refreshForActivity)
      window.removeEventListener('pageshow', refreshForActivity)
      window.removeEventListener('ecfc:topic-activity-form-submitted', refreshForActivity)
      window.removeEventListener('ecfc:topic-activity-admin-replied', refreshForActivity)
      window.removeEventListener('ecfc:topic-activity-form-replied', refreshForActivity)
    }
  }, [canInteract, currentUserId, loadTopicEligibility, topicActivityId])

  function openTopicActivityForm() {
    if (!topicActivityId) return
    window.dispatchEvent(new CustomEvent('ecfc:topic-activity-open-form', { detail: { activityId: topicActivityId } }))
  }

  function beforeSingleCommentSubmit() {
    if (!topicActivityId || !currentUserId || !canInteract || topicEligibilityLoadedKey !== topicEligibilityKey || topicEligibilityLoading || topicEligibilityError || topicEligibility?.commentLimit !== 'SINGLE' || !topicEligibility.canComment) return Promise.resolve(false)
    if (singleCommentDecisionRef.current) return Promise.resolve(false)
    setSingleCommentConfirmOpen(true)
    return new Promise<boolean>((resolve) => {
      singleCommentDecisionRef.current = resolve
    })
  }

  useEffect(() => () => {
    const resolve = singleCommentDecisionRef.current
    singleCommentDecisionRef.current = null
    resolve?.(false)
  }, [pathname, postId, topicActivityId])

  function cancelSingleComment() {
    setSingleCommentConfirmOpen(false)
    const resolve = singleCommentDecisionRef.current
    singleCommentDecisionRef.current = null
    resolve?.(false)
  }

  function confirmSingleComment() {
    setSingleCommentConfirmOpen(false)
    const resolve = singleCommentDecisionRef.current
    singleCommentDecisionRef.current = null
    resolve?.(true)
  }

  useEffect(() => {
    if (!singleCommentConfirmOpen) return
    if (!topicActivityId || topicEligibilityLoading || topicEligibilityError || topicEligibility?.commentLimit !== 'SINGLE' || !topicEligibility.canComment) cancelSingleComment()
  }, [singleCommentConfirmOpen, topicActivityId, topicEligibility, topicEligibilityError, topicEligibilityLoading])

  const topicRootComposerUnlocked = !topicActivityId || Boolean(
    currentUserId
      && !topicEligibilityLoading
      && !topicEligibilityError
      && topicEligibilityLoadedKey === topicEligibilityKey
      && topicEligibility?.canComment,
  )
  useEffect(() => {
    setReplyDrafts(readPostReplyDrafts(postId))
    setDraftsLoadedFor(postId)
  }, [postId])
  useEffect(() => {
    const postPath = `/posts/${postId}`
    if (pathname && pathname !== postPath) {
      clearPostReplyDrafts(postId)
      setReplyDrafts({})
      return
    }

    return () => {
      const clearIfPostLeft = () => {
        if (window.location.pathname !== postPath) clearPostReplyDrafts(postId)
      }
      // App Router may update the URL just after the page subtree unmounts.
      // Check across the transition window so a real post-to-post navigation
      // does not leave the old post's session fallback behind, while a refresh
      // or same-post query change keeps the temporary draft.
      const delays = [0, 50, 250, 1000]
      clearIfPostLeft()
      delays.forEach((delay) => window.setTimeout(clearIfPostLeft, delay))
    }
  }, [pathname, postId])
  useEffect(() => {
    setReplies(initialReplies.map(normalizeReply).filter((reply): reply is ReplyItem => Boolean(reply)))
    setMyReplies((initialMyReplies || []).map(normalizeReply).filter((reply): reply is ReplyItem => Boolean(reply)))
    setReplyCount(Math.max(initialReplyCount, 0))
  }, [initialReplies, initialMyReplies, initialReplyCount])
  useEffect(() => { setTopicReviewCounts(initialTopicReviewCounts) }, [initialTopicReviewCounts])
  useEffect(() => { setViewPagination(pagination); reviewSyncRequestRef.current += 1 }, [pagination, topicReviewFilter, topicCommentTab, topicPlatformFilter, sort, direction])
  useEffect(() => () => { reviewSyncRequestRef.current += 1 }, [postId])
  useEffect(() => {
    const previous = previousCommentViewRef.current
    const current = { page: pagination.page, sort, direction }
    previousCommentViewRef.current = current
    const reason = navigationReasonRef.current
    if (!reason) return
    navigationReasonRef.current = null
    const viewChanged = previous.page !== current.page || previous.sort !== current.sort || previous.direction !== current.direction
    if (!viewChanged || !shouldScrollToPostRepliesTop(reason, Boolean(focusId))) return

    let settleFrame: number | null = null
    const frame = window.requestAnimationFrame(() => {
      settleFrame = window.requestAnimationFrame(() => {
        commentsTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      if (settleFrame !== null) window.cancelAnimationFrame(settleFrame)
    }
  }, [direction, focusId, initialReplies, pagination.page, sort])
  const allReplies = useMemo(() => {
    const byId = new Map<string, ReplyItem>()
    replies.forEach((reply) => byId.set(reply.id, reply))
    myReplies.forEach((reply) => byId.set(reply.id, reply))
    return Array.from(byId.values())
  }, [myReplies, replies])
  const tree = useMemo(() => buildReplyTree(allReplies), [allReplies])
  const replyMap = useMemo(() => buildReplyMap(allReplies), [allReplies])
  const pageRootReplies = useMemo(() => buildReplyTree(replies).get(null) || [], [replies])
  const { my: myRootReplies, visible: visibleRootReplies } = useMemo(
    () => splitViewerPostReplyRoots(pageRootReplies, myReplies),
    [myReplies, pageRootReplies],
  )
  const filteredRootReplies = useMemo(() => canReviewTopicActivity
    ? visibleRootReplies.filter((reply) => matchesTopicReviewFilter(reply, topicReviewFilter))
    : visibleRootReplies, [canReviewTopicActivity, topicReviewFilter, visibleRootReplies])

  async function syncReviewCounts() {
    const requestId = ++reviewSyncRequestRef.current
    try {
      const query = new URLSearchParams({ page: String(viewPagination.page), pageSize: String(viewPagination.pageSize), sort, direction })
      if (topicReviewFilter !== 'ALL') query.set('topicStatus', topicReviewFilter)
      if (topicCommentTab === 'DISCUSSION') query.set('topicTab', 'discussion')
      else if (topicCommentTab === 'PLATFORM' && topicPlatformFilter) query.set('topicPlatform', topicPlatformFilter)
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/replies?${query}`, { credentials: 'same-origin', cache: 'no-store' })
      const data = await response.json()
      if (requestId !== reviewSyncRequestRef.current) return
      if (!response.ok || !data?.topicActivity?.reviewCounts || !Array.isArray(data.replies)) throw new Error('review sync failed')
      setTopicReviewCounts(data.topicActivity.reviewCounts)
      const flatten = (rows: unknown[]): ReplyItem[] => rows.flatMap((row) => {
        const reply = normalizeReply(row)
        if (!reply) return []
        const children = (row as { replies?: unknown[] }).replies
        return [reply, ...flatten(Array.isArray(children) ? children : [])]
      })
      const refreshed = flatten([...(data.pinned ? [data.pinned] : []), ...data.replies])
      if (topicCommentTab === 'ALL') {
        setReplies((current) => {
          const currentById = new Map(current.map((reply) => [reply.id, reply]))
          const roots = new Set(refreshed.filter((reply) => !reply.parentId).map((reply) => reply.id))
          // Keep existing nested branches and visual author metadata when their
          // root is still on this page. Only replace the authoritative status.
          const kept = new Set(roots)
          let changed = true
          while (changed) { changed = false; for (const reply of current) if (reply.parentId && kept.has(reply.parentId) && !kept.has(reply.id)) { kept.add(reply.id); changed = true } }
          const freshIds = new Set(refreshed.map((reply) => reply.id))
          return [...refreshed.map((reply) => currentById.has(reply.id) ? { ...currentById.get(reply.id)!, topicActivitySubmission: reply.topicActivitySubmission } : reply), ...current.filter((reply) => reply.parentId && kept.has(reply.id) && !freshIds.has(reply.id))]
        })
        if (Number.isInteger(data.page) && Number.isInteger(data.totalPages)) setViewPagination({ page: data.page, total: data.total, totalPages: data.totalPages, pageSize: data.pageSize })
      } else setReplies(refreshed)
      const freshById = new Map(refreshed.map((reply) => [reply.id, reply]))
      setMyReplies((current) => current.map((reply) => freshById.get(reply.id) || reply))
      setTopicReviewSyncError('')
    } catch {
      if (requestId === reviewSyncRequestRef.current) setTopicReviewSyncError('评论已更新，审核列表同步失败，请重试同步')
    }
  }

  function buildCommentHref(nextSort: PostReplySort, nextDirection: PostReplyDirection, nextPage: number) {
    const params = new URLSearchParams(searchParams.toString())
    params.delete('sort')
    params.delete('focus')
    params.delete('commentId')
    params.delete('replyId')
    params.delete('reply')
    params.set('commentSort', nextSort)
    if (nextSort === 'floor') params.set('direction', nextDirection)
    else params.delete('direction')
    if (nextPage <= 1) params.delete('commentPage')
    else params.set('commentPage', String(nextPage))
    const query = params.toString()
    return `${pathname}${query ? `?${query}` : ''}`
  }

  function changeCommentSort(nextSort: PostReplySort) {
    if (nextSort === 'hot' && sort === 'hot') return
    const nextDirection = nextSort === 'floor' && sort === 'floor'
      ? (direction === 'asc' ? 'desc' : 'asc')
      : 'asc'
    navigationReasonRef.current = 'sort'
    router.push(buildCommentHref(nextSort, nextDirection, 1), { scroll: false })
  }

  function changeCommentPage(nextPage: number) {
    if (nextPage === viewPagination.page) return
    navigationReasonRef.current = 'pagination'
    router.push(buildCommentHref(sort, direction, nextPage), { scroll: false })
  }

  function changeTopicReviewFilter(nextFilter: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN') {
    if (!topicActivityId || !canReviewTopicActivity || nextFilter === topicReviewFilter) return
    const params = new URLSearchParams(searchParams.toString())
    if (nextFilter === 'ALL') params.delete('topicStatus')
    else params.set('topicStatus', nextFilter)
    params.delete('commentPage')
    const query = params.toString()
    navigationReasonRef.current = 'pagination'
    router.push(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
  }

  function changeTopicCommentTab(nextTab: 'ALL' | 'DISCUSSION' | 'PLATFORM', platformKey?: string) {
    if (!topicActivityId) return
    if (nextTab === 'PLATFORM' && !topicPlatformTabs.some((tab) => tab.platformKey === platformKey)) return
    if (nextTab === topicCommentTab && (nextTab !== 'PLATFORM' || platformKey === topicPlatformFilter)) return
    const params = new URLSearchParams(searchParams.toString())
    params.delete('commentPage')
    params.delete('topicTab')
    params.delete('topicPlatform')
    if (nextTab === 'DISCUSSION') params.set('topicTab', 'discussion')
    if (nextTab === 'PLATFORM' && platformKey) params.set('topicPlatform', platformKey)
    const query = params.toString()
    navigationReasonRef.current = 'pagination'
    router.push(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
  }

  function openReviewDialog(reply: ReplyItem, action: ReviewConfirmAction) {
    if (!canReviewTopicActivity || !reply.topicActivitySubmission || reviewingSubmissionId || reviewLoadingRef.current) return
    setReviewError('')
    setReviewRejectReason('')
    setReviewDialog({ reply, action })
  }

  async function confirmReview() {
    const target = reviewDialog
    const submission = target?.reply.topicActivitySubmission
    if (!canReviewTopicActivity || !target || !submission || reviewLoadingRef.current) return
    reviewLoadingRef.current = true
    reviewSyncRequestRef.current += 1
    setReviewLoading(true)
    setReviewingSubmissionId(submission.id)
    setReviewError('')
    const status = target.action
    const rejectReason = reviewRejectReason.trim()
    try {
      const response = await fetch(`/api/admin/topic-activity-submissions/${encodeURIComponent(submission.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...(rejectReason ? { rejectReason } : {}) }),
      })
      const data = await response.json().catch(() => ({})) as { message?: string; submission?: { id: string; status: TopicSubmissionStatus; rejectReason?: string | null }; alreadyCounted?: boolean; participation?: { countedInActivity?: boolean } }
      if (!response.ok || !data.submission) throw new Error(data.message || '审核操作失败，请稍后重试')
      const update = (items: ReplyItem[]) => items.map((item) => {
        if (!item.topicActivitySubmission || item.author.id !== target.reply.author.id) return item
        const alreadyCounted = data.participation?.countedInActivity ?? (data.submission!.status === 'APPROVED' || items.some((other) => other.author.id === item.author.id && other.topicActivitySubmission?.id !== submission.id && other.topicActivitySubmission?.status === 'APPROVED'))
        return { ...item, topicActivitySubmission: { ...item.topicActivitySubmission, alreadyCounted, ...(item.topicActivitySubmission.id === submission.id ? { status: data.submission!.status, rejectReason: data.submission!.rejectReason || null } : {}) } }
      })
      setReplies(update)
      setMyReplies(update)
      // Preserve rows, children, expansion and route; filter the new status.
      setTopicReviewCounts((counts) => counts && submission.status !== data.submission!.status ? {
        ...counts,
        [submission.status]: Math.max(0, counts[submission.status] - 1),
        [data.submission!.status]: counts[data.submission!.status] + 1,
      } : counts)
      setReviewDialog(null)
      setReviewRejectReason('')
      void syncReviewCounts()
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : '审核操作失败，请稍后重试')
    } finally {
      reviewLoadingRef.current = false
      setReviewLoading(false)
      setReviewingSubmissionId(null)
    }
  }

  async function toggleLike(replyId: string) {
    if (!canInteract) return
    const response = await fetch(`/api/replies/${replyId}/like`, { method: 'POST' })
    if (await redirectToLoginAfterConfirmedSessionInvalid(response, `/api/replies/${replyId}/like`)) return
    const data = await response.json().catch(() => ({}))
    if (!response.ok) return
    const updateLike = (current: ReplyItem[]) => current.map((reply) => reply.id === replyId
      ? { ...reply, liked: Boolean(data.isLiked), likeCount: Number(data.likeCount) || 0 }
      : reply)
    setReplies(updateLike)
    setMyReplies(updateLike)
  }

  async function togglePin(reply: ReplyItem) {
    if (!canInteract || !canPinPostReply({ currentUserId, postAuthorId, parentId: reply.parentId }) || pinningReplyId) return
    const pinned = !reply.isPinned
    setPinningReplyId(reply.id)
    const response = await fetch(`/api/replies/${reply.id}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned }),
    })
    if (await redirectToLoginAfterConfirmedSessionInvalid(response, `/api/replies/${reply.id}/pin`)) {
      setPinningReplyId(null)
      return
    }
    if (response.status === 401) {
      setPinningReplyId(null)
      return
    }
    if (response.ok) {
      setReplies((current) => {
        const updated = current.map((item) => item.id === reply.id
          ? { ...item, isPinned: pinned }
          : pinned && item.parentId === null ? { ...item, isPinned: false } : item)
        if (!pinned) return updated
        const pinnedReply = updated.find((item) => item.id === reply.id)
        return pinnedReply ? [pinnedReply, ...updated.filter((item) => item.id !== reply.id)] : updated
      })
      setMyReplies((current) => current.map((item) => item.id === reply.id
        ? { ...item, isPinned: pinned }
        : pinned && item.parentId === null ? { ...item, isPinned: false } : item))
      router.refresh()
    }
    setPinningReplyId(null)
  }

  function replyLikeButton(reply: ReplyItem) {
    if (!canInteract) return <span className="text-xs font-black text-slate-400">点赞 {reply.likeCount}</span>
    return (
      <button type="button" onClick={() => void toggleLike(reply.id)} className="text-xs font-black text-brand-700">
        {reply.liked ? '取消点赞' : '点赞'} {reply.likeCount}
      </button>
    )
  }

  function openReplyComposer(target: { id: string; name: string }) {
    if (!canInteract) return
    setReplyTo(target)
    if (window.matchMedia('(max-width: 767px)').matches) setMobileReplySheetOpen(true)
  }

  function scrollToMyComments() {
    const firstComment = myRootReplies[0]
    if (!firstComment) return
    const params = new URLSearchParams(searchParams.toString())
    params.set('commentId', firstComment.id)
    const query = params.toString()
    router.push(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
  }

  useEffect(() => {
    if (!focusId) {
      focusScrollKeyRef.current = null
      return
    }
    const focusScrollKey = `${postId}:${focusId}`
    if(getPostProfileReturn()){focusScrollKeyRef.current=focusScrollKey;return}
    if (focusScrollKeyRef.current === focusScrollKey) return
    let current = replyMap.get(focusId)
    if (!current) return
    while (current.parentId && replyMap.has(current.parentId)) current = replyMap.get(current.parentId)!
    if (current.id !== focusId && !expandedReplies[current.id]) {
      setExpandedReplies((value) => ({ ...value, [current.id]: true }))
      return
    }
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(`reply-${focusId}`)
      if (!target) return
      focusScrollKeyRef.current = focusScrollKey
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target?.classList.add('notification-focus-target')
    })
    const timer = window.setTimeout(() => {
      document.getElementById(`reply-${focusId}`)?.classList.remove('notification-focus-target')
    }, 2600)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [expandedReplies, focusId, postId, replyMap])

  useEffect(() => {
    if (!activeReplyId) return
    if (window.matchMedia('(max-width: 767px)').matches) return
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(`reply-form-${activeReplyId}`)
      target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      target?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeReplyId])

  useEffect(() => {
    const onFocusComposer = (event: Event) => {
      const detail = (event as CustomEvent<{ postId?: string }>).detail
      if (detail?.postId !== postId || !currentUserId || !canInteract) return
      setReplyTo(null)
      if (window.matchMedia('(max-width: 767px)').matches) {
        setMobileReplySheetOpen(true)
        return
      }
      window.requestAnimationFrame(() => {
        const composer = document.getElementById(`post-primary-composer-${postId}`)
        composer?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        composer?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
      })
    }
    window.addEventListener('ecfc:focus-post-composer', onFocusComposer)
    return () => window.removeEventListener('ecfc:focus-post-composer', onFocusComposer)
  }, [canInteract, currentUserId, postId])

  useEffect(() => {
    const onOpenReplySheet = (event: Event) => {
      const detail = (event as CustomEvent<{ postId?: string }>).detail
      if (detail?.postId !== postId || !currentUserId || !canInteract) return
      setReplyTo(null)
      setMobileReplySheetOpen(true)
    }
    window.addEventListener('ecfc:open-post-reply-sheet', onOpenReplySheet)
    return () => window.removeEventListener('ecfc:open-post-reply-sheet', onOpenReplySheet)
  }, [canInteract, currentUserId, postId])

  function findRootReplyId(replyId: string) {
    let current = replyMap.get(replyId)
    const visited = new Set<string>()
    while (current?.parentId && replyMap.has(current.parentId) && !visited.has(current.id)) {
      visited.add(current.id)
      current = replyMap.get(current.parentId)
    }
    return current?.id || null
  }

  function addReply(reply: unknown) {
    const created = normalizeReply(reply)
    if (!created) return
    setReplies((current) => current.some((item) => item.id === created.id) ? current : [...current, created])
    if (!created.parentId && currentUserId === created.author.id) {
      setMyReplies((current) => current.some((item) => item.id === created.id) ? current : [created, ...current])
    }
    const nextReplyCount = replyCount + 1
    setReplyCount(nextReplyCount)
    const rootId = created.parentId ? findRootReplyId(created.parentId) : null
    if (rootId) setExpandedReplies((current) => ({ ...current, [rootId]: true }))
    if (topicActivityId && !created.parentId && topicEligibility?.commentLimit === 'SINGLE') {
      setTopicEligibility((current) => current
        ? { ...current, canComment: false, hasUsedSingleComment: true, blockReason: 'COMMENT_LIMIT_REACHED' }
        : current)
    }
    window.dispatchEvent(new CustomEvent('ecfc:post-reply-count', { detail: { postId, count: nextReplyCount } }))
    if (topicActivityId && canReviewTopicActivity && !created.parentId) void syncReviewCounts()
    else if (!window.matchMedia('(max-width: 767px)').matches) router.refresh()
  }

  function removeReply(replyId: string, result: DeleteCommentResult) {
    const byParent = buildReplyTree(allReplies)
    const collectIds = (parentId: string): string[] => (byParent.get(parentId) || []).flatMap((reply) => [reply.id, ...collectIds(reply.id)])
    const removeIds = new Set([replyId, ...collectIds(replyId)])
    setReplies((current) => current.filter((reply) => !removeIds.has(reply.id)))
    setMyReplies((current) => current.filter((reply) => !removeIds.has(reply.id)))
    const nextReplyCount = typeof result.replyCount === 'number'
      ? Math.max(result.replyCount, 0)
      : Math.max(replyCount - removeIds.size, 0)
    setReplyCount(nextReplyCount)
    window.dispatchEvent(new CustomEvent('ecfc:post-reply-count', { detail: { postId, count: nextReplyCount } }))
    if (topicActivityId && canReviewTopicActivity && !replyMap.get(replyId)?.parentId) void syncReviewCounts()
  }

  function collectThreadReplies(rootId: string) {
    const result: Array<{ reply: ReplyItem; replyToName: string }> = []
    const visited = new Set<string>()
    const visit = (parentId: string) => {
      if (visited.has(parentId)) return
      visited.add(parentId)
      const parent = replyMap.get(parentId)
      const parentName = parent ? parent.author.nickname || 'E院用户' : ''
      ;(tree.get(parentId) || []).forEach((child) => {
        result.push({ reply: child, replyToName: parentName })
        visit(child.id)
      })
    }
    visit(rootId)
    return result
  }

  function renderCompactReply(item: { reply: ReplyItem; replyToName: string }) {
    const { reply, replyToName } = item
      const name = reply.author.nickname || 'E院用户'
    const avatar = profileImageUrl(reply.author.profile?.avatarUrl || reply.author.avatarUrl)
    const canDelete = currentUserId === reply.author.id || canManageReplies
    const replyBody = splitContentImages(reply.content)

    return (
      <div key={reply.id} id={`reply-${reply.id}`} className="min-w-0 scroll-mt-20 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <PostProfileAvatar identity={{id:reply.author.id,uid:reply.author.uid,name,avatarUrl:avatar}} className="avatar-frame-fit-slot grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full bg-brand-950 text-[10px] font-black text-white">
            <SafeAvatar src={avatar} name={name} uid={reply.author.uid} frameOutset={4} scene="comments" />
          </PostProfileAvatar>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <UserDisplayName name={name} uid={reply.author.uid} postProfileCard={{id:reply.author.id,uid:reply.author.uid,name,avatarUrl:avatar}} className="font-black text-brand-950" badges={reply.author.equippedBadges} badge={reply.author.equippedBadge} compact maxDisplay={1} />
              <span className="font-bold text-slate-400">{formatDate(new Date(reply.createdAt))}</span>
              <IpRegionLabel ipRegion={reply.ipRegion} />
            </div>
            {(!reply.voice||replyBody.text||replyToName)?<p className="post-reply-body mt-1 min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6 text-slate-700">
              {replyToName ? <span className="font-black text-brand-700">回复 @{replyToName}：</span> : null}
              <MentionText text={replyBody.text} mentions={reply.mentions} />
            </p>:null}
            {reply.voice?<VoiceCommentPlayer voice={reply.voice} canReport={Boolean(currentUserId&&currentUserId!==reply.author.id)}/>:null}
            {reply.stickerUrl ? (
              <div className="mt-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={publicImageVariantUrl(reply.stickerUrl, 'thumb-sm') || reply.stickerUrl} alt="表情" className="max-h-20 max-w-20 object-contain" loading="lazy" />
              </div>
            ) : null}
            {replyBody.images.length ? <div className="mt-2 grid grid-cols-2 gap-2">{replyBody.images.map((url, imageIndex) => <ImageViewer key={url} src={contentImageSrc(url)} alt={`${name} 的回复图片 ${imageIndex + 1}`} imageClassName="h-auto max-h-48 w-full object-contain" />)}</div> : null}
            <div className="mt-1 flex flex-wrap items-center gap-3">
              {replyLikeButton(reply)}
              {currentUserId && canInteract ? (
                <button
                  type="button"
                  onClick={() => openReplyComposer({ id: reply.id, name })}
                  className="text-xs font-black text-brand-700"
                >
                  回复
                </button>
              ) : null}
              {canDelete ? (
              <DeleteReplyButton replyId={reply.id} label="删除" variant="text" confirmDescription={reply.topicActivitySubmission ? '这条评论属于话题活动参与内容。删除后该条参与将撤回；若用户还有其他已通过内容，活动参与仍有效。已发奖励不会自动追回。' : undefined} onDeleted={(result) => removeReply(reply.id, result)} />
              ) : null}
            </div>
            <LikeAvatars
              likers={reply.likers || []}
              totalCount={reply.likeCount}
              listUrl={`/api/replies/${reply.id}/like`}
              className="mt-1.5"
            />
            {currentUserId && canInteract && replyTo?.id === reply.id ? (
              <div id={`reply-form-${reply.id}`} className="post-reply-inline-composer mt-3">
                <ReplyForm
                  postId={postId}
                  allowImageAttachments={!topicActivityId || topicAllowImageAttachments}
                  isTopicRootComment={Boolean(topicActivityId)}
                  replyTo={replyTo}
                  onReplyCancel={() => setReplyTo(null)}
                  onReplyCreated={addReply}
                  draftContent={replyDrafts[replyDraftKey(replyTo)] || ''}
                  mentionDraftScope={currentUserId && draftsLoadedFor === postId ? { viewerId: currentUserId, key: replyDraftKey(replyTo) } : undefined}
                  onDraftChange={(content) => updateReplyDraft(replyDraftKey(replyTo), content)}
                  onDraftClear={() => clearReplyDraft(replyDraftKey(replyTo))}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  function renderReply(reply: ReplyItem) {
    if (topicActivityId && reply.topicActivitySubmission?.rewardEntryId) return <TopicActivityPlatformSubmissionCard
      key={reply.id} activityId={topicActivityId} commentId={reply.id} submission={reply.topicActivitySubmission}
      author={reply.author} createdAt={reply.createdAt} currentUserId={currentUserId} canReview={canReviewTopicActivity}
      onReviewed={(status) => {
        const update = (items: ReplyItem[]) => items.map((item) => item.id === reply.id && item.topicActivitySubmission
          ? { ...item, topicActivitySubmission: { ...item.topicActivitySubmission, status } } : item)
        setReplies(update); setMyReplies(update)
        void syncReviewCounts()
      }} />
    const name = reply.author.nickname || 'E院用户'
    const avatar = profileImageUrl(reply.author.profile?.avatarUrl || reply.author.avatarUrl)
    const children = collectThreadReplies(reply.id)
    const showAll = Boolean(expandedReplies[reply.id])
    const visibleChildren = showAll ? children : children.slice(0, 3)
    const canDelete = currentUserId === reply.author.id || canManageReplies
    const replyBody = splitContentImages(reply.content)
    const submission = reply.topicActivitySubmission
    const reviewableSubmission = submission && isReviewableTopicActivitySubmission({ isV2Activity: topicActivityV2Enabled, rewardEntryId: submission.rewardEntryId }) ? submission : null
    const canShowReviewActions = Boolean(submission && canShowTopicActivityCommentReviewActions({ canReview: canReviewTopicActivity, isV2Activity: topicActivityV2Enabled, status: submission.status, rewardEntryId: submission.rewardEntryId }))

    return (
      <article key={reply.id} id={`reply-${reply.id}`} data-post-profile-expanded={showAll?reply.id:undefined} className="min-w-0 scroll-mt-20">
        <div className="post-reply-card min-w-0 rounded-xl border p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3 text-sm font-bold text-slate-500">
            <span className="flex min-w-0 items-center gap-2 text-brand-950">
              <PostProfileAvatar identity={{id:reply.author.id,uid:reply.author.uid,name,avatarUrl:avatar}} className="avatar-frame-fit-slot grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-brand-950 text-white">
                <SafeAvatar src={avatar} name={name} uid={reply.author.uid} frameOutset={4} scene="comments" />
              </PostProfileAvatar>
              <span><UserDisplayName name={name} uid={reply.author.uid} postProfileCard={{id:reply.author.id,uid:reply.author.uid,name,avatarUrl:avatar}} badges={reply.author.equippedBadges} badge={reply.author.equippedBadge} compact maxDisplay={1} /></span>
            </span>
            {reply.isPinned ? <span className="rounded bg-sky-50 px-2 py-1 text-xs font-black text-brand-700">置顶</span> : null}
            <span>{reply.parentId === null && reply.floorNumber !== null ? `${reply.floorNumber}楼 · ` : ''}{formatDate(new Date(reply.createdAt))}</span>
            <IpRegionLabel ipRegion={reply.ipRegion} />
          </div>
          {(!reply.voice||replyBody.text)?<p className="post-reply-body min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] leading-7 text-slate-700">
            <MentionText text={replyBody.text} mentions={reply.mentions} />
          </p>:null}
          {reply.voice?<VoiceCommentPlayer voice={reply.voice} canReport={Boolean(currentUserId&&currentUserId!==reply.author.id)}/>:null}
          {reply.stickerUrl ? (
            <div className="mt-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={publicImageVariantUrl(reply.stickerUrl, 'thumb-sm') || reply.stickerUrl} alt="表情" className="max-h-20 max-w-20 object-contain" loading="lazy" />
            </div>
          ) : null}
          {replyBody.images.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2">{replyBody.images.map((url, imageIndex) => <ImageViewer key={url} src={contentImageSrc(url)} alt={`${name} 的回复图片 ${imageIndex + 1}`} imageClassName="h-auto max-h-72 w-full object-contain" />)}</div> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {replyLikeButton(reply)}
            {currentUserId && canInteract ? (
              <button
                type="button"
                onClick={() => openReplyComposer({ id: reply.id, name })}
                className="rounded-full bg-sky-50 px-3 py-1 text-xs font-black text-brand-700"
              >
                回复
              </button>
            ) : null}
            {canInteract && canPinPostReply({ currentUserId, postAuthorId, parentId: reply.parentId }) ? (
              <button
                type="button"
                disabled={pinningReplyId === reply.id}
                onClick={() => void togglePin(reply)}
                className="rounded-full bg-sky-50 px-3 py-1 text-xs font-black text-brand-700 disabled:opacity-50"
              >
                {reply.isPinned ? '取消置顶' : '置顶'}
              </button>
            ) : null}
            {canDelete ? (
              <DeleteReplyButton replyId={reply.id} confirmDescription={reply.topicActivitySubmission ? '这条评论属于话题活动参与内容。删除后该条参与将撤回；若用户还有其他已通过内容，活动参与仍有效。已发奖励不会自动追回。' : undefined} onDeleted={(result) => removeReply(reply.id, result)} />
            ) : null}
            {topicActivityId && reply.topicActivitySubmission ? (
              <>
                {reviewableSubmission ? <span className={`rounded-full px-3 py-1 text-xs font-black ${reviewableSubmission.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700' : reviewableSubmission.status === 'REJECTED' ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}>{reviewableSubmission.status === 'APPROVED' ? '已通过' : reviewableSubmission.status === 'REJECTED' ? '未通过' : reviewableSubmission.status === 'WITHDRAWN' ? '已撤回' : '待审核'}</span> : null}
                {canShowReviewActions ? <>
                  <button type="button" disabled={Boolean(reviewingSubmissionId)} onClick={() => openReviewDialog(reply, 'APPROVED')} className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700 disabled:opacity-50">{reviewingSubmissionId === reply.topicActivitySubmission.id ? '处理中…' : '通过'}</button>
                  <button type="button" disabled={Boolean(reviewingSubmissionId)} onClick={() => openReviewDialog(reply, 'REJECTED')} className="rounded-full bg-rose-50 px-3 py-1 text-xs font-black text-rose-700 disabled:opacity-50">拒绝</button>
                </> : null}
                {canReviewTopicActivity && reply.topicActivitySubmission.alreadyCounted && reply.topicActivitySubmission.status === 'PENDING' ? <span className="text-xs font-bold text-slate-500">已计入本活动</span> : null}
                {canReviewTopicActivity && typeof reply.topicActivitySubmission.formSubmissionCount === 'number' ? reply.topicActivitySubmission.formSubmissionCount > 0 ? <a href={`/posts/${postId}?formUserId=${encodeURIComponent(reply.author.id)}#topic-activity-admin-forms-${topicActivityId}`} className="text-xs font-bold text-[var(--primary)]">已提交表单（{reply.topicActivitySubmission.formSubmissionCount}） · 查看资料</a> : <span className="text-xs text-[var(--foreground-muted)]">尚未填写表单</span> : null}
                {reviewableSubmission?.status === 'REJECTED' && reviewableSubmission.rejectReason ? <span className="basis-full text-xs text-rose-700">拒绝原因：{reviewableSubmission.rejectReason}</span> : null}
              </>
            ) : null}
          </div>
          <LikeAvatars
            likers={reply.likers || []}
            totalCount={reply.likeCount}
            listUrl={`/api/replies/${reply.id}/like`}
            className="mt-2"
          />
        </div>
        {currentUserId && canInteract && replyTo?.id === reply.id ? (
          <div id={`reply-form-${reply.id}`} className="post-reply-inline-composer mt-3">
            <ReplyForm
              postId={postId}
                allowImageAttachments={!topicActivityId || topicAllowImageAttachments}
              replyTo={replyTo}
              onReplyCancel={() => setReplyTo(null)}
              onReplyCreated={addReply}
              draftContent={replyDrafts[replyDraftKey(replyTo)] || ''}
              mentionDraftScope={currentUserId && draftsLoadedFor === postId ? { viewerId: currentUserId, key: replyDraftKey(replyTo) } : undefined}
              onDraftChange={(content) => updateReplyDraft(replyDraftKey(replyTo), content)}
              onDraftClear={() => clearReplyDraft(replyDraftKey(replyTo))}
            />
          </div>
        ) : null}
        {visibleChildren.length ? (
          <div className="post-reply-thread mt-2 ml-3 space-y-1 pl-3 sm:ml-4 sm:pl-4">
            {visibleChildren.map((child) => renderCompactReply(child))}
            {children.length > 3 ? (
              <button
                type="button"
                onClick={() => setExpandedReplies((current) => ({ ...current, [reply.id]: !showAll }))}
                className="py-1 text-xs font-black text-brand-700"
              >
                {showAll ? '收起回复' : `展开剩余 ${children.length - 3} 条回复`}
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
    )
  }

  return (
    <>
    <section id={`post-comments-${postId}`} data-post-profile-replies className="post-replies-section min-w-0 max-w-full scroll-mt-16 space-y-3">
      {topicCommentTab !== 'PLATFORM' && currentUserId && canInteract && !replyTo ? (
        <div id={`post-primary-composer-${postId}`} data-post-primary-composer={postId}>
          {!topicRootComposerUnlocked ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-black text-amber-800">
              <p>{topicEligibilityLoading ? '正在检查评论资格…' : topicEligibilityError ? '评论资格加载失败，请重试。' : topicCommentBlockMessage(topicEligibility?.blockReason || null)}</p>
              {topicEligibilityError ? <button type="button" onClick={() => void loadTopicEligibility()} className="mt-3 min-h-10 rounded-sm border border-amber-300 bg-white px-3 text-sm font-black text-amber-800">重试</button> : null}
              {!topicEligibilityLoading && !topicEligibilityError && topicEligibility?.blockReason === 'FORM_REQUIRED_BEFORE_COMMENT' ? <button type="button" onClick={openTopicActivityForm} className="mt-3 min-h-10 rounded-sm bg-brand-700 px-3 text-sm font-black text-white">填写表单</button> : null}
            </div>
          ) : (
            <div>
              <div className="post-replies-desktop-composer">
                <ReplyForm
                  postId={postId}
                  onReplyCancel={() => setReplyTo(null)}
                  allowImageAttachments={!topicActivityId || topicAllowImageAttachments}
                  isTopicRootComment={Boolean(topicActivityId)}
                  onReplyCreated={addReply}
                  beforeSubmit={topicActivityId && topicEligibility?.commentLimit === 'SINGLE' ? beforeSingleCommentSubmit : undefined}
                  draftContent={replyDrafts[replyDraftKey(null)] || ''}
                  mentionDraftScope={currentUserId && draftsLoadedFor === postId ? { viewerId: currentUserId, key: replyDraftKey(null) } : undefined}
                  onDraftChange={(content) => updateReplyDraft(replyDraftKey(null), content)}
                  onDraftClear={() => clearReplyDraft(replyDraftKey(null))}
                />
              </div>
              {hideMobileComposer ? null : (
                <div className="post-replies-mobile-composer-trigger">
                  <button
                    type="button"
                    onClick={() => setMobileReplySheetOpen(true)}
                    aria-label={'\u6253\u5f00\u56de\u590d\u7f16\u8f91\u5668'}
                  >
                    {'\u5199\u4e0b\u4f60\u7684\u56de\u590d\uff0c\u8f93\u5165 @ \u63d0\u53ca\u597d\u53cb\u2026'}
                  </button>
                </div>
              )}            </div>
          )}
          {myRootReplies.length ? (
            <button
              type="button"
              onClick={scrollToMyComments}
              className="text-left text-xs font-black text-brand-700"
            >
              你已经评论过这个帖子 · 查看我的评论
            </button>
          ) : null}
        </div>
      ) : topicCommentTab !== 'PLATFORM' && !currentUserId ? (
        <div className="post-replies-login rounded-xl p-5 text-center font-bold text-slate-600">请先登录后再回复。</div>
      ) : null}

      {myRootReplies.length ? <div id={`post-my-comments-${postId}`} className="post-replies-my-comments">
        <button type="button" onClick={scrollToMyComments} className="text-left text-xs font-black text-brand-700">我的评论（{myRootReplies.length}） · 查看我的评论</button>
      </div> : null}

      <div ref={commentsTopRef} className="post-replies-top">
        <h2 className="text-2xl font-black text-brand-950">回复 {replyCount}</h2>
      </div>
      {commentsLoadError ? <p role="alert" className="border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-black text-amber-800">评论加载失败，请刷新评论区重试。帖子正文仍可正常浏览。</p> : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-bold text-slate-500">排序</span>
        <div role="tablist" aria-label="评论排序" className="post-replies-sort-tabs inline-flex rounded-full bg-slate-100 p-1">
          <button
            type="button"
            role="tab"
            aria-selected={sort === 'floor'}
            data-selected={sort === 'floor' ? 'true' : 'false'}
            aria-label={`楼层${sort === 'floor' ? (direction === 'asc' ? '正序' : '倒序') : '正序'}`}
            onClick={() => changeCommentSort('floor')}
            className={`post-replies-sort-tab rounded-full px-3 py-1 text-xs font-black transition ${sort === 'floor' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-brand-700'}`}
          >
            楼层{sort === 'floor' ? (direction === 'asc' ? ' ↑' : ' ↓') : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sort === 'hot'}
            data-selected={sort === 'hot' ? 'true' : 'false'}
            onClick={() => changeCommentSort('hot')}
            className={`post-replies-sort-tab rounded-full px-3 py-1 text-xs font-black transition ${sort === 'hot' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-brand-700'}`}
          >
            最热
          </button>
        </div>
      </div>
      {topicActivityId && canReviewTopicActivity ? <div role="tablist" aria-label="话题活动评论审核筛选" className="flex flex-wrap gap-2">
        {([['ALL', '全部'], ['PENDING', '待审核'], ['APPROVED', '已通过'], ['REJECTED', '已拒绝'], ['WITHDRAWN', '已撤回']] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={topicReviewFilter === value} onClick={() => changeTopicReviewFilter(value)} className={`rounded-full border px-3 py-1.5 text-xs font-black ${topicReviewFilter === value ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-600'}`}>{label}{topicReviewCounts ? `（${topicReviewCountForFilter(topicReviewCounts, value)}）` : ''}</button>)}
      </div> : null}
      {topicActivityId ? <div className={wrapTopicPlatformTabs ? 'min-w-0 pb-1' : 'min-w-0 overflow-x-auto pb-1'}>
        <div role="tablist" aria-label="话题活动评论分区" className={wrapTopicPlatformTabs ? 'flex min-w-0 flex-wrap gap-2 [&>button]:min-w-0 [&>button]:max-w-full [&>button]:break-words' : 'flex min-w-max gap-2'}>
          <button type="button" role="tab" aria-selected={topicCommentTab === 'ALL'} onClick={() => changeTopicCommentTab('ALL')} className={`rounded-full border px-3 py-1.5 text-xs font-black ${topicCommentTab === 'ALL' ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-600'}`}>全部</button>
          <button type="button" role="tab" aria-selected={topicCommentTab === 'DISCUSSION'} onClick={() => changeTopicCommentTab('DISCUSSION')} className={`rounded-full border px-3 py-1.5 text-xs font-black ${topicCommentTab === 'DISCUSSION' ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-600'}`}>活动讨论</button>
          {topicPlatformTabs.map((tab) => <button key={tab.platformKey} type="button" role="tab" aria-selected={topicCommentTab === 'PLATFORM' && topicPlatformFilter === tab.platformKey} onClick={() => changeTopicCommentTab('PLATFORM', tab.platformKey)} className={`rounded-full border px-3 py-1.5 text-xs font-black ${topicCommentTab === 'PLATFORM' && topicPlatformFilter === tab.platformKey ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-600'}`}>{tab.platformName}</button>)}
        </div>
      </div> : null}
      {topicReviewSyncError ? <p role="alert">{topicReviewSyncError}<button type="button" onClick={() => void syncReviewCounts()}>重试同步</button></p> : null}
      {hotReplyIds?.length ? (
        <div className="post-replies-hot-list p-4">
          <h3 className="font-black text-brand-950">热门评论</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {hotReplyIds.map((id, index) => {
              const reply = replyMap.get(id)
              if (!reply) return null
              const name = reply.author.nickname || 'E院用户'
              return <a key={id} href={`#reply-${id}`} className="post-replies-hot-link px-3 py-2 text-xs font-black text-brand-700">热门 #{index + 1} · <UserDisplayName name={name} uid={reply.author.uid} badges={reply.author.equippedBadges} badge={reply.author.equippedBadge} compact maxDisplay={1} /> · {reply.likeCount} 赞</a>
            })}
          </div>
        </div>
      ) : null}
      {focusId && !replyMap.has(focusId) ? <p className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-black text-amber-800">该内容已被删除或无法查看</p> : null}
      {filteredRootReplies.length === 0 ? (
        <div className="post-replies-empty rounded-xl border-dashed p-8 text-center text-slate-500">还没有回复。</div>
      ) : filteredRootReplies.length ? (
        <div className="space-y-3">
          {filteredRootReplies.map((reply) => renderReply(reply))}
        </div>
      ) : null}
      {viewPagination.totalPages > 1 ? (
        <Pagination
          currentPage={viewPagination.page}
          totalPages={viewPagination.totalPages}
          onPageChange={changeCommentPage}
          ariaLabel="评论分页"
          className="post-replies-pagination"
        />
      ) : null}

    </section>
    {topicCommentTab !== 'PLATFORM' && currentUserId && canInteract && (topicRootComposerUnlocked || Boolean(replyTo)) ? (
      <PostReplyBottomSheet
        open={mobileReplySheetOpen}
        postId={postId}
        replyTo={replyTo}
        onClose={closeMobileReplySheet}
        onReplyCreated={addReply}
        beforeSubmit={topicActivityId && topicEligibility?.commentLimit === 'SINGLE' && !replyTo ? beforeSingleCommentSubmit : undefined}
        confirmationOpen={singleCommentConfirmOpen}
        onConfirmationCancel={cancelSingleComment}
        allowImageAttachments={!topicActivityId || topicAllowImageAttachments}
        isTopicRootComment={Boolean(topicActivityId) && !replyTo}
        draftContent={replyDrafts[replyDraftKey(replyTo)] || ''}
        mentionDraftScope={currentUserId && draftsLoadedFor === postId ? { viewerId: currentUserId, key: replyDraftKey(replyTo) } : undefined}
        onDraftChange={(content) => updateReplyDraft(replyDraftKey(replyTo), content)}
        onDraftClear={() => clearReplyDraft(replyDraftKey(replyTo))}
      />
    ) : null}
    <SingleCommentConfirmDialog
      open={singleCommentConfirmOpen}
      onConfirm={confirmSingleComment}
      onCancel={cancelSingleComment}
    />
    <ReviewConfirmDialog
      open={Boolean(reviewDialog)}
      action={reviewDialog?.action || 'APPROVED'}
      alreadyCounted={Boolean(reviewDialog?.reply.topicActivitySubmission?.alreadyCounted)}
      rejectReason={reviewRejectReason}
      onRejectReasonChange={setReviewRejectReason}
      loading={reviewLoading}
      error={reviewError}
      onConfirm={() => void confirmReview()}
      onCancel={() => {
        if (reviewLoadingRef.current) return
        setReviewError('')
        setReviewDialog(null)
      }}
    />
    </>
  )
}
