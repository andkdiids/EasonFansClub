'use client'
import { compareActionableConversationOrder } from '@/lib/friend-conversation-order'
import { DecorationSlot } from '@/components/decorations/DecorationSlot'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { StickerPicker, type PickerSticker } from '@/components/StickerPicker'
import { DirectMessageQuoteMenu, useDirectMessageQuoteMenu } from '@/components/DirectMessageQuoteMenu'
import { directMessageReferenceId, summarizeDirectQuote, unavailableDirectQuote, type DirectQuoteView } from '@/lib/direct-message-quote'
import { copyText } from '@/lib/share'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FriendGroupDialog, type FriendGroupDialogMode } from '@/components/FriendGroupDialog'
import { FriendAlphabetIndex } from '@/components/FriendAlphabetIndex'
import { FriendProfileCard } from '@/components/FriendProfileCard'
import type { QuickRelation } from '@/lib/quick-relationship'
import { FriendDockBodyBoundary } from '@/components/FriendDockBodyBoundary'
import { AddFriendButton } from '@/components/FriendRequestActions'
import { SafeAvatar } from '@/components/SafeAvatar'
import type { FriendDockUser, RelationshipStatus, UndercoverPresence } from '@/lib/friend-types'
import { deriveFriendDockUnread } from '@/lib/friend-dock-unread'
import { profileImageUrl } from '@/lib/images'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { mergeUniqueFriendPage, UNGROUPED_FRIEND_GROUP_ID } from '@/lib/friend-grouping'
import { getFriendDisplayName, normalizeFriendRemark } from '@/lib/friend-display-name'
import {
  groupFriendsByLetter,
  resolveFriendIndexTarget,
  type FriendDirectoryLetter,
} from '@/lib/friend-directory'
import {
  calculateFriendListRestoredScrollTop,
  createFriendListReturnState,
  type FriendListReturnState,
} from '@/lib/friend-list-return-state'
import { compareFriendConversationOrder } from '@/lib/friend-conversation-order'
import type { UnreadSummary } from '@/lib/notifications'
import { formatUid } from '@/lib/uid'
import { UserDisplayName } from '@/components/UserDisplayName'
import { GrowthDockPane, useGrowthDockController, type GrowthOverview } from '@/components/GrowthPanel'
import { FriendSwipePager } from '@/components/FriendSwipePager'
import { ACTIVITY_DOCK_WARM_TTL, buildDockListStamp, buildGrowthDockCache, invalidateGrowthDockCache, cacheDockQuery, canStartDockValidation, finishDockValidation } from '@/lib/activity-dock-warm'
import type { PostShareMessageView } from '@/lib/post-share-types'
import type { MaterialShareMessageView } from '@/lib/material-share-types'
import { canRecallDirectMessage, RECALLED_DIRECT_MESSAGE_TEXT } from '@/lib/direct-message-recall'
import { recordFriendDockDiag } from '@/lib/friend-dock-diagnostics'
import { detectFriendDockCssSupport, getFriendDockPanelHeight } from '@/lib/friend-dock-layout'
import { createUUID } from '@/lib/utils/uuid'

type MessageStatus = 'SENDING' | 'SENT' | 'READ' | 'FAILED'
type ComposerSendSource = 'text' | 'sticker' | 'image' | 'card' | 'link' | 'other'

type ChatRelation = {
  relation: string
  canSendFirstMessage: boolean
  canSendNormalMessage: boolean
  firstMessageUsed: boolean
  isBlocked: boolean
}
type FriendListViewMode = 'alphabetical' | 'groups'
type FriendDockTab = 'chat' | 'contacts'
type GrowthDockView = 'today' | 'new-life'
type FriendDockPrimaryTab = FriendDockTab | GrowthDockView
const PRIMARY_DOCK_TABS: readonly FriendDockPrimaryTab[] = ['chat', 'contacts', 'today', 'new-life']
type GrowthOverviewSignal = {
  today: { complete: boolean }
  newLife: { completedCount: number; total: number; items: Array<{ completed?: boolean; claimed?: boolean }> }
}
type Message = {
  id: string
  content: string
  senderId: string
  createdAt: string
  type?: string | null
  clientMessageId: string | null
  readAt: string | null
  sequence?: string | null
  status?: MessageStatus
  stickerId?: string | null
  stickerUrl?: string | null
  postShare?: PostShareMessageView | null
  materialShare?: MaterialShareMessageView | null
  recalled?: boolean
  quotable?: boolean
  quote?: DirectQuoteView
  pendingQuoteId?: string
}

type DirectQuoteDraft = { targetMessageId: string; preview: DirectQuoteView }
type QuoteReceipt = { messageId: string; quote: DirectQuoteView }
type QuoteWindow = { beginning: string; ending: string }
type ChatHistoryAnchor = { pane: HTMLDivElement; rowId?: string; offset: number; previousTop: number; previousHeight: number }


function conversationRank(row: ConversationSummary) {
  return { stableId: row.id, latestMessageAt: row.lastMessageAt ? new Date(row.lastMessageAt) : null,
    fallbackAt: new Date(0), isPinned: Boolean(row.pinnedAt), unreadCount: row.unreadCount || 0 }
}
type FriendGroup = {
  id: string
  name: string
  sortOrder: number
  count: number
}

type FriendGroupPagination = {
  page: number
  total: number
  hasMore: boolean
}

type ConversationSummary = {
  id: string
  lastMessageAt: string | null
  pinnedAt: string | null
  otherUser: FriendDockUser
  latestMessage: {
    id: string
    content: string
    createdAt: string
    senderId: string
    type?: string | null
    recalled?: boolean
    preview?: string
  } | null
  unreadCount: number
}

function compareConversationSummaries(left: ConversationSummary, right: ConversationSummary) {
  return compareFriendConversationOrder(
    {
      latestMessageAt: left.lastMessageAt ? new Date(left.lastMessageAt) : null,
      fallbackAt: left.lastMessageAt ? new Date(left.lastMessageAt) : new Date(0),
      stableId: left.id,
      isPinned: Boolean(left.pinnedAt),
    },
    {
      latestMessageAt: right.lastMessageAt ? new Date(right.lastMessageAt) : null,
      fallbackAt: right.lastMessageAt ? new Date(right.lastMessageAt) : new Date(0),
      stableId: right.id,
      isPinned: Boolean(right.pinnedAt),
    },
  )
}

const emptySummary: UnreadSummary = {
  notifications: 0,
  system: 0,
  replies: 0,
  likes: 0,
  wall: 0,
  feedbackReplies: 0,
  feedback: 0,
  friendRequests: 0,
  directMessages: 0,
  messages: 0,
  review: 0,
  total: 0,
}

function createMessageId() {
  // 统一安全 UUID 工具：旧 iOS WKWebView 没有 crypto.randomUUID，也不退化为弱随机。
  return createUUID()
}

type FriendDockProps = { currentUserId: string; unreadSummary?: UnreadSummary; unreadSummaryAvailable?: boolean }
export function FriendDock(props: FriendDockProps) {
  // Account changes synchronously unmount every private row, request and UI cache.
  return <ViewerPrivateDock key={props.currentUserId} {...props} />
}

function ViewerPrivateDock(props:FriendDockProps) {
  const [revoked,setRevoked] = useState(false)
  const {currentUserId}=props
  useEffect(() => {
    const revoke = () => setRevoked(true)
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(`eason-private-sync:${currentUserId}`) : null
    if(channel)channel.onmessage=(event)=>{if(event.data?.userId===currentUserId && event.data?.type==='logout')revoke()}
    window.addEventListener('activity-dock:auth-expired',revoke)
    return ()=>{channel?.close();window.removeEventListener('activity-dock:auth-expired',revoke)}
  },[currentUserId])
  return revoked ? null : <FriendDockForViewer {...props} />
}

function FriendDockForViewer({
  currentUserId,
  unreadSummary = emptySummary,
  unreadSummaryAvailable = true,
}: FriendDockProps) {
  // Notification and direct-message counts have separate meanings. Only the
  // floating launcher combines them; all controls consume the same summary.
  const pathname = usePathname()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [friends, setFriends] = useState<FriendDockUser[]>([])
  const [searchResults, setSearchResults] = useState<FriendDockUser[]>([])
  const [friendGroups, setFriendGroups] = useState<FriendGroup[]>([])
  const [groupFriends, setGroupFriends] = useState<Record<string, FriendDockUser[]>>({})
  const [groupPagination, setGroupPagination] = useState<Record<string, FriendGroupPagination>>({})
  const [loadingGroupIds, setLoadingGroupIds] = useState<Set<string>>(new Set())
  const [friendListReady, setFriendListReady] = useState(false)
  const [ungroupedCount, setUngroupedCount] = useState(0)
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(new Set())
  const [friendListViewMode, setFriendListViewMode] = useState<FriendListViewMode>('alphabetical')
  const [activeTab, setActiveTab] = useState<FriendDockTab>('chat')
  const [feeEntry,setFeeEntry] = useState<{recordId:string|null;token:number}|null>(null)
  const feeOrigin = useRef<HTMLElement|null>(null)
  const feeSeq = useRef(0)
  const clearFeeEntry=useCallback(()=>setFeeEntry(null),[])
  const [growthView, setGrowthView] = useState<GrowthDockView | null>(null)
  const [, setGrowthSignals] = useState<GrowthOverviewSignal | null>(null)
  const [activeAlphabetLetter, setActiveAlphabetLetter] = useState<FriendDirectoryLetter | null>(null)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [friendTotal, setFriendTotal] = useState(0)
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [conversationsLoaded, setConversationsLoaded] = useState(false)
  const [markConversationReadEnabled, setMarkConversationReadEnabled] = useState(false)
  const [readingConversationId, setReadingConversationId] = useState<string | null>(null)
  const pendingReadRef = useRef(new Set<string>())
  const [nextConversationOffset, setNextConversationOffset] = useState<number | null>(null)
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false)
  const [conversationPagingError, setConversationPagingError] = useState('')
  const conversationUnreadCount = useMemo(
    () => conversations.reduce((total, conversation) => total + Math.max(0, conversation.unreadCount || 0), 0),
    [conversations],
  )
  const { notifications: notificationUnreadCount, directMessages: directUnreadCount, combined: friendDockUnreadCount } =
    deriveFriendDockUnread(unreadSummary, unreadSummaryAvailable, conversationsLoaded ? conversationUnreadCount : null)
  const [loadingConversations, setLoadingConversations] = useState(false)
  const [pinningConversationId, setPinningConversationId] = useState<string | null>(null)
  const [chatListError, setChatListError] = useState('')
  const [loadingList, setLoadingList] = useState(false)
  const [refreshingFriendList, setRefreshingFriendList] = useState(false)
  const [profileFriend, setProfileFriend] = useState<FriendDockUser | null>(null)
  const [conversationId, setConversationId] = useState('')
  const [chatFriend, setChatFriend] = useState<FriendDockUser | null>(null)
  const [chatActionsOpen, setChatActionsOpen] = useState(false)
  const [activeConversationMenuId, setActiveConversationMenuId] = useState<string | null>(null)
  const [clearingChat, setClearingChat] = useState(false)
  const [deleteChatTarget, setDeleteChatTarget] = useState<ConversationSummary | null>(null)
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [quoteDraft, setQuoteDraft] = useState<DirectQuoteDraft | null>(null)
  const [quoteAnchorJump, setQuoteAnchorJump] = useState('')
  const [highlightedQuoteAnchor, setHighlightedQuoteAnchor] = useState('')
  const [quoteWindow, setQuoteWindow] = useState<QuoteWindow | null>(null)
  const quoteMenu = useDirectMessageQuoteMenu(open && Boolean(chatFriend))
  const dismissQuoteMenu = quoteMenu.dismiss
  const quoteHistory = useRef<Message[]>([])
  quoteHistory.current = messages
  const quoteDraftRef = useRef(quoteDraft)
  quoteDraftRef.current = quoteDraft
  const recalledTargets = useRef(new Set<string>())
  const quoteJumpVersion = useRef(0)
  const liveSyncVersion = useRef(0)
  const [chatRelation, setChatRelation] = useState<ChatRelation | null>(null)
  const [content, setContent] = useState('')
  const [pendingSticker, setPendingSticker] = useState<PickerSticker | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [recallClock, setRecallClock] = useState(0)
  const [recallingMessageId, setRecallingMessageId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [friendGroupDialog, setFriendGroupDialog] = useState<{ mode: FriendGroupDialogMode; group: FriendGroup | null } | null>(null)
  const [friendGroupDialogName, setFriendGroupDialogName] = useState('')
  const [friendGroupDialogError, setFriendGroupDialogError] = useState('')
  const [friendGroupDialogBusy, setFriendGroupDialogBusy] = useState(false)
  const [deleteFriendGroupTarget, setDeleteFriendGroupTarget] = useState<FriendGroup | null>(null)
  const [deletingFriendGroupId, setDeletingFriendGroupId] = useState<string | null>(null)
  const [newMessageNotice, setNewMessageNotice] = useState(false)
  const [hasOlderMessages, setHasOlderMessages] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [viewport, setViewport] = useState({ height: 0, top: 0 })
  const [isMobileDrawer, setIsMobileDrawer] = useState(false)
  const [hasCoarsePrimaryPointer, setHasCoarsePrimaryPointer] = useState(false)
  const [cssSupport, setCssSupport] = useState({
    dvh: false,
    svh: false,
    min: false,
    colorMix: false,
    visualViewport: false,
  })
  const panelRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const messageListRef = useRef<HTMLDivElement>(null)
  const olderHistoryAnchorRef = useRef<ChatHistoryAnchor | null>(null)
  const friendListRef = useRef<HTMLDivElement>(null)
  const chatListRef = useRef<HTMLDivElement>(null)
  const messageInputRef = useRef<HTMLTextAreaElement>(null)
  // A sticker is a click-to-send action. Keep a short-lived guard so closing
  // the inline picker or committing the optimistic message cannot restore the
  // text composer focus on mobile. A deliberate user focus clears the guard.
  const stickerSendFocusGuardRef = useRef(false)
  const composerFocusIntentRef = useRef(false)
  const cursorRef = useRef('')
  const beforeCursorRef = useRef('')
  const nearBottomRef = useRef(true)
  const initialChatBottomRef = useRef<{ session: number; conversationId: string } | null>(null)
  const backdropCloseTimerRef = useRef(0)
  const sendingMessageIdsRef = useRef(new Set<string>())
  const chatSessionRef = useRef(0)
  const viewerLiveRef = useRef(true)
  const growthCache = useRef(buildGrowthDockCache<GrowthOverview>())
  const primaryIndex = PRIMARY_DOCK_TABS.indexOf(growthView ?? activeTab)
  const [neighborsWarm, setNeighborsWarm] = useState(false)
  // Only the Contacts neighbor prewarms a read-only snapshot. Normal Today entry makes one authoritative request.
  const growthController = useGrowthDockController({
    enabled: open && !chatFriend && Boolean(growthView),
    prewarm: open && !chatFriend && primaryIndex === 1,
    cache: growthCache.current,
    onOverviewChange: setGrowthSignals,
  })
  const conversationRowsReady = useRef(false)
  const conversationStamp = useRef(buildDockListStamp())
  const conversationOrderVersion = useRef<string | null>(null)
  const conversationUnreadEpoch = useRef(0)
  const contactsStamp = useRef({ alphabetical: buildDockListStamp(), groups: buildDockListStamp() })
  const contactRows = useRef<Partial<Record<FriendListViewMode, { rows: FriendDockUser[]; page: number }>>>({})
  const activeListMode = useRef<FriendListViewMode>('alphabetical')
  const activeDock = useRef({ open: false, activeTab: 'chat' as FriendDockTab, growthView: null as GrowthDockView | null, chatFriend: null as FriendDockUser | null })
  activeDock.current = { open, activeTab, growthView, chatFriend }
  const searchCache = useRef(new Map<string, { rows: FriendDockUser[]; freshUntil: number }>())
  const searchScroll = useRef(new Map<string, number>())
  const searchRequests = useRef(new Map<string, Promise<FriendDockUser[]>>())
  const searchEpoch = useRef(0)
  const [searchRetry,setSearchRetry] = useState(0)
  const latestQuery = useRef('')
  const dirtyGroupCache = useRef(false)
  useEffect(() => {
    viewerLiveRef.current = true
    return () => { viewerLiveRef.current = false }
  }, [])
  const conversationRequestRef = useRef(0)
  const friendsRef = useRef<FriendDockUser[]>([])
  const friendListRestorePendingRef = useRef(false)
  const friendListReturnStateRef = useRef<FriendListReturnState | null>(null)
  const friendListScrollTopByModeRef = useRef<Record<FriendListViewMode, number>>({ alphabetical: 0, groups: 0 })
  const chatListScrollTopRef = useRef(0)
  const groupRequestRef = useRef(new Map<string, number>())
  const attemptedGroupLoads = useRef(new Set<string>())
  const friendGroupDialogSubmittingRef = useRef(false)
  const friendGroupDialogComposingRef = useRef(false)
  const openChatRef = useRef<(friend: FriendDockUser) => void>(() => {})
  const isSearchMode = query.trim().length > 0

  const clearFriendListReturnState = useCallback(() => {
    friendListRestorePendingRef.current = false
    friendListReturnStateRef.current = null
  }, [])

  const saveFriendListReturnState = useCallback((friendId: string) => {
    const list = friendListRef.current
    const row = list
      ? Array.from(list.querySelectorAll<HTMLElement>('[data-friend-id]')).find((item) => item.dataset.friendId === friendId)
      : null
    const listTop = list?.getBoundingClientRect().top || 0
    const rowTop = row?.getBoundingClientRect().top
    const state = createFriendListReturnState({
      friendId,
      scrollTop: list?.scrollTop || 0,
      scrollY: window.scrollY,
      viewportOffset: typeof rowTop === 'number' ? rowTop - listTop : null,
      query: debouncedQuery,
    })
    friendListReturnStateRef.current = state
    friendListRestorePendingRef.current = false
  }, [debouncedQuery])

  // 统一表情面板选中系统 emoji 时，在当前光标处插入并恢复焦点
  const insertEmoji = useCallback((emoji: string) => {
    const input = messageInputRef.current
    const start = input?.selectionStart ?? content.length
    const end = input?.selectionEnd ?? content.length
    const next = `${content.slice(0, start)}${emoji}${content.slice(end)}`.slice(0, 1000)
    const cursor = Math.min(start + emoji.length, next.length)
    // Selecting a system emoji is an explicit composer action, so it is
    // allowed to restore the existing input focus behavior.
    stickerSendFocusGuardRef.current = false
    setContent(next)
    window.requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(cursor, cursor)
    })
  }, [content])

  const resetQuoteState = useCallback(() => {
    dismissQuoteMenu()
    setQuoteDraft(null)
    setQuoteAnchorJump('')
    setHighlightedQuoteAnchor('')
    setQuoteWindow(null)
    quoteHistory.current = []
    olderHistoryAnchorRef.current = null
    recalledTargets.current.clear()
    quoteJumpVersion.current++
    liveSyncVersion.current++
  }, [dismissQuoteMenu])

  const resetChat = useCallback(() => {
    resetQuoteState()
    chatSessionRef.current += 1
    sendingMessageIdsRef.current.clear()
    setChatFriend(null)
    setChatActionsOpen(false)
    setActiveConversationMenuId(null)
    setConversationId('')
    setMessages([])
    setContent('')
    setPendingSticker(null)
    setPickerOpen(false)
    setSending(false)
    setRecallClock(0)
    setRecallingMessageId(null)
    setPinningConversationId(null)
    setClearingChat(false)
    setError('')
    cursorRef.current = ''
    beforeCursorRef.current = ''
    nearBottomRef.current = true
    setNewMessageNotice(false)
    setHasOlderMessages(false)
    setLoadingOlder(false)
  }, [resetQuoteState])

  const closeDock = useCallback(() => {
    setFeeEntry(null)
    recordFriendDockDiag('close')
    window.clearTimeout(backdropCloseTimerRef.current)
    clearFriendListReturnState()
    setOpen(false)
    setGrowthView(null)
    setProfileFriend(null)
    setFriendGroupDialog(null)
    setFriendGroupDialogName('')
    setFriendGroupDialogError('')
    setDeleteFriendGroupTarget(null)
    setDeleteChatTarget(null)
    resetChat()
    const origin=feeOrigin.current
    feeOrigin.current=null
    window.requestAnimationFrame(() => {
      // A fast keyboard user may already have focused the next notification.
      if(document.activeElement!==document.body && document.activeElement!==null) return
      const next=origin?.isConnected ? origin : toggleRef.current
      next?.focus({preventScroll:true})
    })
  }, [clearFriendListReturnState, resetChat])

  const openFriendList = useCallback((defaultView: GrowthDockView | null = 'today', tab: FriendDockTab = 'chat') => {
    setFeeEntry(null)
    recordFriendDockDiag('open')
    clearFriendListReturnState()
    resetChat()
    setProfileFriend(null)
    setCollapsed(false)

    setFriendGroupDialog(null)
    setFriendGroupDialogName('')
    setFriendGroupDialogError('')
    setDeleteFriendGroupTarget(null)
    setDeleteChatTarget(null)
    setGrowthView(defaultView)
    setActiveTab(tab)

    setOpen(true)
  }, [clearFriendListReturnState, resetChat])

  const notifyClients = useCallback((type: 'friends' | 'messages' | 'unread') => {
    window.dispatchEvent(new Event('unread-summary:refresh'))
    if (type !== 'unread') {
      window.dispatchEvent(new CustomEvent('friend-dock:refresh', { detail: { type } }))
    }
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(`eason-private-sync:${currentUserId}`)
      channel.postMessage({ type, userId: currentUserId })
      channel.close()
    }
  }, [currentUserId])

  const loadGroupFriends = useCallback(async (groupId: string, nextPage = 1, append = false, refreshPages = 1) => {
    attemptedGroupLoads.current.add(groupId)
    const requestId = (groupRequestRef.current.get(groupId) || 0) + 1
    groupRequestRef.current.set(groupId, requestId)
    setLoadingGroupIds((current) => new Set(current).add(groupId))
    try {
      const getPage = async (page: number) => {
        const params = new URLSearchParams({ page: String(page), pageSize: '20', groupId })
        const response = await fetch(`/api/friends/list?${params}`, { credentials: 'same-origin', cache: 'no-store' })
        const result = await response.json().catch(() => ({}))
        if (!response.ok) {
          if (response.status===401 && viewerLiveRef.current) window.dispatchEvent(new Event('activity-dock:auth-expired'))
          throw new Error(result.message || '好友分组加载失败')
        }
        return result
      }
      let data = await getPage(nextPage)
      let incoming = Array.isArray(data.friends) ? data.friends as FriendDockUser[] : []
      // Revalidating an expanded group builds the entire visible range before
      // replacing anything. Do not collapse already loaded pages or shift scroll.
      for (let page=nextPage+1; page<=refreshPages && data.hasMore; page++) {
        if (!viewerLiveRef.current || groupRequestRef.current.get(groupId)!==requestId) return
        data = await getPage(page)
        incoming = mergeUniqueFriendPage(incoming, Array.isArray(data.friends) ? data.friends : [], true)
      }
      if (!viewerLiveRef.current || groupRequestRef.current.get(groupId)!==requestId) return
      if (Array.isArray(data.groups)) setFriendGroups(data.groups as FriendGroup[])
      if (Number.isSafeInteger(data.ungroupedCount) && data.ungroupedCount >= 0) setUngroupedCount(data.ungroupedCount)
      setGroupFriends((current) => ({
        ...current,
        [groupId]: mergeUniqueFriendPage(current[groupId] || [], incoming, append),
      }))
      setGroupPagination((current) => ({
        ...current,
        [groupId]: {
          page: Number.isSafeInteger(data.page) ? data.page : nextPage,
          total: Number.isSafeInteger(data.total) ? data.total : incoming.length,
          hasMore: Boolean(data.hasMore),
        },
      }))
    } catch (loadError) {
      if (loadError instanceof DOMException && loadError.name === 'AbortError') return
      if (groupRequestRef.current.get(groupId) === requestId) {
        setError(loadError instanceof Error ? loadError.message : '好友分组加载失败')
      }
    } finally {
      if (groupRequestRef.current.get(groupId) === requestId) {
        setLoadingGroupIds((current) => {
          const next = new Set(current)
          next.delete(groupId)
          return next
        })
      }
    }
  }, [])

  const refreshLoadedFriendGroups = useCallback(async () => {
    const cached = Object.keys(groupFriends).filter((id) => !collapsedGroupIds.has(id))
    if (!cached.length) return
    setRefreshingFriendList(true)
    try {
      // Sequential per scope avoids a book-wide request burst when several
      // groups are expanded. Warm rows stay mounted while work is in flight.
      for (const id of cached) {
        if (!viewerLiveRef.current || !activeDock.current.open || activeDock.current.growthView ||
            activeDock.current.activeTab!=='contacts' || activeListMode.current!=='groups') {
          dirtyGroupCache.current=true
          break
        }
        await loadGroupFriends(id,1,false,Math.max(1,groupPagination[id]?.page ?? 1))
      }
    } finally {
      if (viewerLiveRef.current) setRefreshingFriendList(false)
    }
  }, [collapsedGroupIds, groupFriends, groupPagination, loadGroupFriends])

  const loadFriends = useCallback(async function validateFriends(nextPage = 1, append = false, signal?: AbortSignal, silent = false, directory = false, force = true) {
    const mode = directory ? 'alphabetical' : 'groups'
    const stamp = contactsStamp.current[mode]
    if (!canStartDockValidation(stamp, force || append)) return
    const warm = contactRows.current[mode]
    const applies = () => viewerLiveRef.current && activeListMode.current === mode && !signal?.aborted
    let ok = false
    recordFriendDockDiag('friends-loading', { requestStatus: 'loading' })
    if (!quiet() && applies()) setLoadingList(true)
    function quiet() { return silent || Boolean(warm) }
    try {
      const params = new URLSearchParams({ page: String(nextPage), pageSize: '30' })
      if (directory) params.set('directory', '1')
      const response = await fetch(`/api/friends/list?${params}`, { signal, credentials: 'same-origin', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (signal?.aborted || !viewerLiveRef.current) return
      if (!response.ok) {
        if (response.status===401) window.dispatchEvent(new Event('activity-dock:auth-expired'))
        recordFriendDockDiag('friends-error', { requestStatus:'error',statusHttp:response.status,errorName:'HttpError' })
        if (applies() && !quiet()) setError(data.message || '好友列表加载失败')
        return
      }
      const incoming = Array.isArray(data.friends) ? data.friends as FriendDockUser[] : []
      if (Array.isArray(data.groups)) setFriendGroups(data.groups as FriendGroup[])
      if (Number.isSafeInteger(data.ungroupedCount) && data.ungroupedCount >= 0) setUngroupedCount(data.ungroupedCount)
      if (Number.isSafeInteger(data.friendTotal) && data.friendTotal >= 0) setFriendTotal(data.friendTotal)
      else if (Number.isSafeInteger(data.total) && data.total >= 0) setFriendTotal(data.total)
      const old = contactRows.current[mode]
      const keepPages = !directory && !append && (old?.page ?? 1)>1 && incoming.length===30
        && incoming.every((item,index)=>old?.rows[index]?.id===item.id)
      const rows = append ? mergeUniqueFriendPage(old?.rows||[],incoming,true)
        : keepPages ? [...incoming,...(old?.rows.slice(30)||[])] : incoming
      const page = directory ? 1 : keepPages ? (old?.page ?? 1) : nextPage
      contactRows.current[mode] = { rows,page }
      if (applies()) {
        friendsRef.current = rows
        setFriends(rows)
        setFriendListReady(true)
        setError('')
      }
      ok = true
      recordFriendDockDiag('friends-loaded', { requestStatus:'ok' })
    } catch (error) {
      if (applies() && !quiet() && !(error instanceof DOMException && error.name==='AbortError')) {
        setError(error instanceof Error ? error.message : '好友列表加载失败')
      }
    } finally {
      const queued = finishDockValidation(stamp,ok)
      if (applies()) setLoadingList(false)
      const current = activeDock.current
      if(queued && applies() && current.open && !current.chatFriend && !current.growthView && current.activeTab==='contacts') {
        void validateFriends(1,false,undefined,true,directory)
      }
    }
  }, [])

  const loadConversations = useCallback(async function validateConversations(silent = false, force = true, offset: number | null = null) {
    const stamp = conversationStamp.current
    if (offset !== null && stamp.inFlight) return false
    if (!canStartDockValidation(stamp, force || offset !== null)) return false
    const requestId = ++conversationRequestRef.current
    const unreadEpoch = conversationUnreadEpoch.current
    const valid = () => viewerLiveRef.current && requestId === conversationRequestRef.current
    const quiet = silent || conversationRowsReady.current
    let ok = false
    if (!quiet) setLoadingConversations(true)
    if (!quiet) setChatListError('')
    if (offset !== null) setLoadingMoreConversations(true)
    setConversationPagingError('')
    try {
      const listUrl = '/api/direct-conversations?badgeDisplay=summary'
      const version = conversationOrderVersion.current
      let pageOffset = offset
      const options = { credentials: 'same-origin', cache: 'no-store' } as const
      const pageUrl = offset === null ? listUrl : `${listUrl}&offset=${offset}${version ? '&orderVersion=' + encodeURIComponent(version) : ''}`
      let response = await fetch(pageUrl, options)
      let data = await response.json().catch(() => ({}))
      if (!valid() || unreadEpoch !== conversationUnreadEpoch.current) return false
      if (offset !== null && response.status === 409 && data.code === 'INBOX_ORDER_CHANGED') {
        // Keep the current rows mounted until the refreshed first page arrives.
        // Do not retry the changed offset against a new ordering.
        response = await fetch(listUrl, options)
        data = await response.json().catch(() => ({}))
        if (!valid() || unreadEpoch !== conversationUnreadEpoch.current) return false
        pageOffset = null
      }
      if(!response.ok){
        if(response.status===401)window.dispatchEvent(new Event('activity-dock:auth-expired'))
        if(offset !== null)setConversationPagingError(data.message||'更多会话加载失败，请重试')
        else if(!quiet)setChatListError(data.message||'聊天列表加载失败')
        return false
      }
      const incoming: ConversationSummary[] = Array.isArray(data.conversations)
        ? data.conversations.filter((item:unknown):item is ConversationSummary=>{
            if (!item || typeof item!=='object') return false
            const candidate=item as Partial<ConversationSummary>
            return typeof candidate.id==='string' && Boolean(candidate.otherUser) && Boolean(candidate.latestMessage)
          })
        : []
      conversationOrderVersion.current = typeof data.orderVersion === 'string' ? data.orderVersion : null
      setMarkConversationReadEnabled(data.markConversationReadEnabled === true)
      setConversations(current => pageOffset === null ? incoming : [...current, ...incoming.filter(row => !current.some(item => item.id === row.id))])
      setNextConversationOffset(Number.isSafeInteger(data.nextOffset) && data.nextOffset > (pageOffset ?? 0) ? data.nextOffset : null)
      conversationRowsReady.current = true
      setConversationsLoaded(true)
      setChatListError('')
      if(Number.isSafeInteger(data.friendTotal)&&data.friendTotal>=0)setFriendTotal(data.friendTotal)
      ok=true
      return true
    }catch(error){
      if (valid() && offset !== null) setConversationPagingError('更多会话加载失败，请重试')
      else if(valid() && !quiet)setChatListError(error instanceof Error?error.message:'聊天列表加载失败')
      return false
    }finally{
      const queued=finishDockValidation(stamp,ok)
      if(valid()){setLoadingConversations(false);setLoadingMoreConversations(false)}
      const current=activeDock.current
      if(queued&&valid()&&current.open&&!current.chatFriend&&!current.growthView&&current.activeTab==='chat') void validateConversations(true)
    }
  }, [])

  async function toggleConversationPin(conversation: ConversationSummary) {
    if (pinningConversationId) return
    const nextPinned = !conversation.pinnedAt
    setPinningConversationId(conversation.id)
    setError('')
    try {
      const response = await fetch(`/api/direct-conversations/${conversation.id}/pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ pinned: nextPinned }),
      })
      const data = await response.json().catch(() => ({})) as { message?: string; pinned?: boolean; pinnedAt?: string | null }
      if (!response.ok) {
        setError(data.message || (nextPinned ? '置顶聊天失败' : '取消置顶失败'))
        return
      }
      setConversations((current) => current
        .map((item) => item.id === conversation.id
          ? { ...item, pinnedAt: data.pinned ? (data.pinnedAt || new Date().toISOString()) : null }
          : item)
        .sort(compareConversationSummaries))
      notifyClients('messages')
    } catch (pinError) {
      setError(pinError instanceof TypeError ? '网络连接中断，请重试' : (nextPinned ? '置顶聊天失败' : '取消置顶失败'))
    } finally {
      setPinningConversationId(null)
    }
  }

  function openFriendGroupDialog(mode: FriendGroupDialogMode, group: FriendGroup | null = null) {
    setError('')
    setFriendGroupDialogError('')
    setFriendGroupDialogName(mode === 'rename' ? group?.name || '' : '')
    friendGroupDialogComposingRef.current = false
    setFriendGroupDialog({ mode, group })
  }

  function closeFriendGroupDialog() {
    if (friendGroupDialogBusy || friendGroupDialogSubmittingRef.current) return
    setFriendGroupDialog(null)
    setFriendGroupDialogName('')
    setFriendGroupDialogError('')
    friendGroupDialogComposingRef.current = false
  }

  function handleFriendGroupDialogCompositionStart() {
    friendGroupDialogComposingRef.current = true
  }

  function handleFriendGroupDialogCompositionEnd() {
    friendGroupDialogComposingRef.current = false
  }

  function handleFriendGroupDialogKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || friendGroupDialogComposingRef.current)) event.preventDefault()
  }

  async function submitFriendGroupDialog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const dialog = friendGroupDialog
    if (!dialog || friendGroupDialogSubmittingRef.current) return
    const name = friendGroupDialogName.trim()
    if (!name) {
      setFriendGroupDialogError('请输入分组名称')
      return
    }
    if (name.length > 30) {
      setFriendGroupDialogError('分组名称最多 30 个字符')
      return
    }

    friendGroupDialogSubmittingRef.current = true
    setFriendGroupDialogBusy(true)
    setFriendGroupDialogError('')
    const isCreate = dialog.mode === 'create'
    const group = dialog.group
    try {
      const response = await fetch(isCreate ? '/api/friend-groups' : `/api/friend-groups/${group?.id || ''}`, {
        method: isCreate ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ name }),
      })
      const data = await response.json().catch(() => ({})) as { group?: FriendGroup; message?: string }
      if (!response.ok || !data.group) {
        setFriendGroupDialogError(data.message || (isCreate ? '创建失败，请重试' : '保存失败，请重试'))
        return
      }
      if (isCreate) {
        setFriendGroups((current) => current.some((item) => item.id === data.group?.id) ? current : [...current, data.group as FriendGroup])
      } else if (group) {
        setFriendGroups((current) => current.map((item) => item.id === group.id ? { ...item, name: data.group?.name || name } : item))
      }
      setFriendGroupDialog(null)
      setFriendGroupDialogName('')
      setFriendGroupDialogError('')
      friendGroupDialogComposingRef.current = false
      notifyClients('friends')
    } catch (requestError) {
      setFriendGroupDialogError(requestError instanceof TypeError ? '网络连接中断，请重试' : '操作失败，请稍后重试')
    } finally {
      friendGroupDialogSubmittingRef.current = false
      setFriendGroupDialogBusy(false)
    }
  }

  async function deleteFriendGroup(group: FriendGroup) {
    if (deletingFriendGroupId) return
    setDeletingFriendGroupId(group.id)
    setError('')
    try {
      const response = await fetch(`/api/friend-groups/${group.id}`, { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' })
      const data = await response.json().catch(() => ({})) as { message?: string }
      if (!response.ok) {
        setError(data.message || '删除分组失败，请重试')
        return
      }
      const update = (items: FriendDockUser[]) => items.map((item) => item.groupId === group.id ? { ...item, groupId: null } : item)
      setFriends((current) => {
        const next = update(current)
        friendsRef.current = next
        return next
      })
      setSearchResults(update)
      setFriendGroups((current) => current.filter((item) => item.id !== group.id))
      setUngroupedCount((current) => current + group.count)
      setCollapsedGroupIds((current) => {
        const next = new Set(current)
        next.delete(group.id)
        return next
      })
      setDeleteFriendGroupTarget(null)
      notifyClients('friends')
    } catch (requestError) {
      setError(requestError instanceof TypeError ? '网络连接中断，请重试' : '删除分组失败，请稍后重试')
    } finally {
      setDeletingFriendGroupId(null)
    }
  }

  async function moveFriendToGroup(friend: FriendDockUser, nextGroupId: string | null) {
    const previousGroupId = friend.groupId || null
    if (previousGroupId === nextGroupId) return
    const response = await fetch(`/api/friends/${friend.id}/group`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: nextGroupId }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      setError(data.message || '移动好友失败')
      return
    }
    const actualGroupId = typeof data.groupId === 'string' ? data.groupId : null
    const update = (items: FriendDockUser[]) => items.map((item) => item.id === friend.id ? { ...item, groupId: actualGroupId } : item)
    setFriends((current) => {
      const next = update(current)
      friendsRef.current = next
      return next
    })
    setSearchResults(update)
    setFriendGroups((current) => current.map((group) => ({
      ...group,
      count: group.count - (previousGroupId === group.id ? 1 : 0) + (actualGroupId === group.id ? 1 : 0),
    })))
    if (!previousGroupId && actualGroupId) setUngroupedCount((current) => Math.max(0, current - 1))
    if (previousGroupId && !actualGroupId) setUngroupedCount((current) => current + 1)
    notifyClients('friends')
  }

  function toggleFriendGroup(groupId: string) {
    const opening = collapsedGroupIds.has(groupId)
    setCollapsedGroupIds((current) => {
      const next = new Set(current)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
    if (opening && groupFriends[groupId] === undefined) void loadGroupFriends(groupId)
  }

  const updateActiveAlphabetLetter = useCallback(() => {
    const list = friendListRef.current
    if (!list || activeTab !== 'contacts' || friendListViewMode !== 'alphabetical' || isSearchMode) {
      setActiveAlphabetLetter(null)
      return
    }

    const sections = Array.from(list.querySelectorAll<HTMLElement>('[data-friend-section]'))
    if (!sections.length) {
      setActiveAlphabetLetter(null)
      return
    }

    const listTop = list.getBoundingClientRect().top
    let currentLetter = sections[0].dataset.friendSection as FriendDirectoryLetter | undefined
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= listTop + 12) {
        currentLetter = section.dataset.friendSection as FriendDirectoryLetter
      } else {
        break
      }
    }
    setActiveAlphabetLetter((current) => current === currentLetter ? current : currentLetter || null)
  }, [activeTab, friendListViewMode, isSearchMode])

  const handleFriendListScroll = useCallback(() => {
    const list = friendListRef.current
    if (!list) return
    const searchKey = query.trim()
    if (searchKey) cacheDockQuery(searchScroll.current, searchKey, list.scrollTop)
    else friendListScrollTopByModeRef.current[friendListViewMode] = list.scrollTop
    updateActiveAlphabetLetter()
  }, [friendListViewMode, query, updateActiveAlphabetLetter])

  const changeFriendListViewMode = useCallback((mode: FriendListViewMode) => {
    if (mode === friendListViewMode) return
    const list = friendListRef.current
    if (list && !query.trim()) friendListScrollTopByModeRef.current[friendListViewMode] = list.scrollTop
    const warm = contactRows.current[mode]
    activeListMode.current = mode
    friendsRef.current = warm?.rows ?? []
    setFriends(warm?.rows ?? [])
    setFriendListReady(Boolean(warm))
    setLoadingList(!warm)
    setActiveAlphabetLetter(null)
    setFriendListViewMode(mode)
    try {
      window.localStorage.setItem(FRIEND_LIST_VIEW_MODE_STORAGE_KEY, mode)
    } catch {
      // A blocked storage area should not disable the view switch.
    }
  }, [friendListViewMode, query])

  const handleFriendSearchChange = useCallback((nextValue: string) => {
    const key = nextValue.trim()
    latestQuery.current = key
    const cached = searchCache.current.get(key)
    setQuery(nextValue)
    setSearchResults(cached?.rows ?? [])
    setError('')
    setLoadingList(key.length >= 2 && !cached)
  }, [])

  const changeFriendDockTab = useCallback((tab: FriendDockTab) => {
    setActiveConversationMenuId(null)
    setGrowthView(null)
    setActiveTab(tab)
    setError('')
    if (tab === 'contacts') {
      setActiveAlphabetLetter(null)
    } else {
      setChatListError('')
    }
  }, [])

  const openGrowthView = useCallback((view: GrowthDockView) => {
    resetChat()
    setProfileFriend(null)
    setError('')
    setGrowthView(view)
    setOpen(true)
  }, [resetChat])

  const selectPrimaryTab = useCallback((tab: FriendDockPrimaryTab) => {
    if (tab === 'today' || tab === 'new-life') {
      openGrowthView(tab)
      return
    }
    changeFriendDockTab(tab)
  }, [changeFriendDockTab, openGrowthView])
  useEffect(() => {
    if (!open) { setNeighborsWarm(false); return }
    if (chatFriend || neighborsWarm) return
    const settled = primaryIndex > 1 ? Boolean(growthController.overview || growthController.error) : primaryIndex === 1 ? Boolean(friendListReady || error) : Boolean(conversationsLoaded || chatListError)
    if (!settled) return
    let frameTwo = 0
    let idleTimer = 0
    const frameOne = requestAnimationFrame(() => { frameTwo = requestAnimationFrame(() => { idleTimer = window.setTimeout(() => setNeighborsWarm(true), 16) }) })
    return () => { cancelAnimationFrame(frameOne); cancelAnimationFrame(frameTwo); window.clearTimeout(idleTimer) }
  }, [open, chatFriend, neighborsWarm, primaryIndex, growthController.overview, growthController.error, friendListReady, error, conversationsLoaded, chatListError])

  useEffect(() => {
    if (!open || chatFriend || !neighborsWarm) return
    const t = window.setTimeout(() => {
      if (primaryIndex === 1 && !conversationsLoaded) void loadConversations(false, false)
      if ((primaryIndex === 0 || primaryIndex === 2) && !friendListReady && !isSearchMode) {
        void loadFriends(1, false, undefined, false, friendListViewMode === 'alphabetical', false)
      }
    }, 120)
    return () => window.clearTimeout(t)
  }, [open, chatFriend, neighborsWarm, primaryIndex, conversationsLoaded, friendListReady, isSearchMode, friendListViewMode, loadFriends, loadConversations])


  useEffect(() => {
    if (!open || !activeConversationMenuId || chatFriend || growthView) return undefined

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-conversation-menu]')) return
      setActiveConversationMenuId(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveConversationMenuId(null)
    }
    document.addEventListener('pointerdown', closeOnPointerDown)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [activeConversationMenuId, chatFriend, growthView, open])

  useEffect(() => {
    friendsRef.current = friends
  }, [friends])

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(`friend-dock:collapsed:${currentUserId}`) === '1')
  }, [currentUserId])

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(FRIEND_LIST_VIEW_MODE_STORAGE_KEY)
      if (stored === 'alphabetical' || stored === 'groups') { activeListMode.current = stored; setFriendListViewMode(stored) }
    } catch {
      // A blocked storage area keeps the default A-Z view.
    }
  }, [currentUserId])

  useEffect(() => {
    const list = friendListRef.current
    if (!list) return
    list.addEventListener('scroll', handleFriendListScroll, { passive: true })
    return () => list.removeEventListener('scroll', handleFriendListScroll)
  }, [handleFriendListScroll])

  useLayoutEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'contacts') return
    const list = friendListRef.current
    if (!list) return
    const key = query.trim()
    list.scrollTop = key ? searchScroll.current.get(key) ?? 0 : friendListScrollTopByModeRef.current[friendListViewMode]
    updateActiveAlphabetLetter()
  }, [activeTab, chatFriend, friendListViewMode, growthView, loadingList, open, query, updateActiveAlphabetLetter])

  useEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'contacts') return
    const frame = window.requestAnimationFrame(updateActiveAlphabetLetter)
    return () => window.cancelAnimationFrame(frame)
  }, [activeTab, chatFriend, friends, friendListViewMode, growthView, isSearchMode, open, updateActiveAlphabetLetter])

  useEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'chat') return
    void loadConversations(conversationsLoaded, false)
  }, [activeTab, chatFriend, conversationsLoaded, growthView, loadConversations, open])

  useLayoutEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'chat' || !conversationsLoaded) return
    if (chatListRef.current) chatListRef.current.scrollTop = chatListScrollTopRef.current
  }, [activeTab, chatFriend, conversationsLoaded, growthView, open])

  useEffect(() => {
    const invalidateGrowthWhileHidden = () => {
      if (!activeDock.current.open || !activeDock.current.growthView) invalidateGrowthDockCache(growthCache.current)
    }
    const profileWhileHidden = () => {
      if (!activeDock.current.open || !activeDock.current.growthView) {
        growthCache.current.freshUntil=0
        growthCache.current.needsReconcile=true
      }
    }
    window.addEventListener('checkin:completed',invalidateGrowthWhileHidden)
    window.addEventListener('growth:forum-like',invalidateGrowthWhileHidden)
    window.addEventListener('user:points-updated',invalidateGrowthWhileHidden)
    window.addEventListener('profile-updated',profileWhileHidden)
    return () => {
      window.removeEventListener('checkin:completed',invalidateGrowthWhileHidden)
      window.removeEventListener('growth:forum-like',invalidateGrowthWhileHidden)
      window.removeEventListener('user:points-updated',invalidateGrowthWhileHidden)
      window.removeEventListener('profile-updated',profileWhileHidden)
    }
  }, [])

  useEffect(() => () => window.clearTimeout(backdropCloseTimerRef.current), [])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const primaryTouch = window.matchMedia('(pointer: coarse)')
    const update = () => {
      setIsMobileDrawer(media.matches)
      setHasCoarsePrimaryPointer(primaryTouch.matches)
    }
    update()
    media.addEventListener?.('change', update)
    primaryTouch.addEventListener?.('change', update)
    return () => {
      media.removeEventListener?.('change', update)
      primaryTouch.removeEventListener?.('change', update)
    }
  }, [])

  useEffect(() => {
    const support = detectFriendDockCssSupport()
    setCssSupport(support)
    // 旧版 WebKit 缺失任一关键尺寸能力时，走 CSS vh 回退 + 像素级内联兜底。
    if (!support.dvh || !support.min) {
      recordFriendDockDiag('layout-fallback', {
        supportsDvh: support.dvh,
        supportsSvh: support.svh,
        supportsMin: support.min,
        supportsColorMix: support.colorMix,
        supportsVisualViewport: support.visualViewport,
      })
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(`friend-dock:collapsed:${currentUserId}`, collapsed ? '1' : '0')
  }, [collapsed, currentUserId])

  useEffect(() => {
    // Keep rapid typing below the friends-list rate-limit window while the
    // server remains the final authority for abuse protection.
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 600)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'contacts') return
    let current = true
    const key = debouncedQuery
    if (!key) {
      setSearchResults([])
      void loadFriends(1, false, undefined, false, friendListViewMode === 'alphabetical', false)
    } else if (key.length < 2) {
      setSearchResults([])
      setLoadingList(false)
    } else {
      const warm = searchCache.current.get(key)
      if (warm) setSearchResults(warm.rows)
      setLoadingList(!warm)
      if (warm && warm.freshUntil > Date.now()) return
      let pending = searchRequests.current.get(key)
      if (!pending) {
        const generation = searchEpoch.current
        const params = new URLSearchParams({ q: key })
        const request = fetch(`/api/friends/list?${params}`, { credentials: 'same-origin', cache: 'no-store' })
          .then(async (response) => {
            const data = await response.json().catch(() => ({}))
            if (!response.ok) {
              if(response.status===401 && viewerLiveRef.current)window.dispatchEvent(new Event('activity-dock:auth-expired'))
              throw new Error(data.message || '搜索失败')
            }
            const rows = Array.isArray(data.results) ? data.results as FriendDockUser[] : []
            if (viewerLiveRef.current && searchEpoch.current===generation) {
              cacheDockQuery(searchCache.current,key,{rows,freshUntil:Date.now()+ACTIVITY_DOCK_WARM_TTL})
            }
            return rows
          }).finally(() => {
            if (searchRequests.current.get(key)===request) searchRequests.current.delete(key)
          })
        searchRequests.current.set(key,request)
        pending = request
      }
      const generation = searchEpoch.current
      pending.then((rows) => {
        if (current && viewerLiveRef.current && generation===searchEpoch.current && latestQuery.current===key) setSearchResults(rows)
      }).catch((error) => {
        if (current && viewerLiveRef.current && latestQuery.current===key && !warm) setError(error instanceof Error ? error.message : '搜索失败')
      }).finally(() => {
        if (current && viewerLiveRef.current && latestQuery.current===key) setLoadingList(false)
      })
    }
    return () => { current = false }
  }, [activeTab, chatFriend, debouncedQuery, friendListViewMode, growthView, loadFriends, open, searchRetry])

  useEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'contacts' || isSearchMode || friendListViewMode !== 'groups' || !friendListReady || refreshingFriendList || !dirtyGroupCache.current) return
    dirtyGroupCache.current = false
    void refreshLoadedFriendGroups()
  }, [activeTab, chatFriend, friendListReady, friendListViewMode, growthView, isSearchMode, open, refreshLoadedFriendGroups, refreshingFriendList])

  useEffect(() => {
    if (!open || chatFriend || primaryIndex > 2 || isSearchMode || friendListViewMode !== 'groups' || !friendListReady) return
    const scopes = [
      { id: UNGROUPED_FRIEND_GROUP_ID, count: ungroupedCount },
      ...friendGroups.map((group) => ({ id: group.id, count: group.count })),
    ]
    scopes.forEach((scope) => {
      if (collapsedGroupIds.has(scope.id) || groupFriends[scope.id] !== undefined || loadingGroupIds.has(scope.id) || attemptedGroupLoads.current.has(scope.id)) return
      if (scope.count === 0) {
        setGroupFriends((current) => ({ ...current, [scope.id]: [] }))
        setGroupPagination((current) => ({ ...current, [scope.id]: { page: 1, total: 0, hasMore: false } }))
        return
      }
      void loadGroupFriends(scope.id)
    })
  }, [primaryIndex, chatFriend, collapsedGroupIds, friendGroups, friendListReady, friendListViewMode, groupFriends, isSearchMode, loadingGroupIds, loadGroupFriends, open, ungroupedCount])

  useEffect(() => {
    if (!open || growthView || chatFriend || activeTab !== 'contacts' || loadingList || loadingGroupIds.size > 0 || refreshingFriendList || !friendListRestorePendingRef.current) return
    const state = friendListReturnStateRef.current
    if (!state || state.query !== debouncedQuery) {
      clearFriendListReturnState()
      return
    }

    const groupScopes = [
      { id: UNGROUPED_FRIEND_GROUP_ID, count: ungroupedCount },
      ...friendGroups.map((group) => ({ id: group.id, count: group.count })),
    ]
    const listDataReady = debouncedQuery
      ? true
      : friendListViewMode === 'alphabetical'
        ? friendListReady
        : friendListReady && groupScopes.every((scope) => (
          collapsedGroupIds.has(scope.id) || scope.count === 0 || groupFriends[scope.id] !== undefined
        ))
    if (!listDataReady) return

    let frame = 0
    let attempts = 0
    const restore = () => {
      const list = friendListRef.current
      if (!list) return
      const row = Array.from(list.querySelectorAll<HTMLElement>('[data-friend-id]')).find((item) => item.dataset.friendId === state?.friendId) || null
      const listRect = list.getBoundingClientRect()
      const rowRect = row?.getBoundingClientRect()
      const maxScrollTop = Math.max(0, list.scrollHeight - list.clientHeight)
      list.scrollTop = calculateFriendListRestoredScrollTop({
        currentScrollTop: list.scrollTop,
        fallbackScrollTop: state?.scrollTop || 0,
        maxScrollTop,
        containerTop: listRect.top,
        friendTop: rowRect?.top ?? null,
        savedViewportOffset: state?.viewportOffset ?? null,
      })
      if (!row && attempts < 4) {
        attempts += 1
        frame = window.requestAnimationFrame(restore)
        return
      }
      clearFriendListReturnState()
    }
    frame = window.requestAnimationFrame(restore)
    return () => window.cancelAnimationFrame(frame)
  }, [activeTab, chatFriend, clearFriendListReturnState, collapsedGroupIds, debouncedQuery, friendGroups, friendListReady, friendListViewMode, groupFriends, growthView, isSearchMode, loadingGroupIds, loadingList, open, refreshingFriendList, ungroupedCount])

  useEffect(() => {
    clearFriendListReturnState()
    setFeeEntry(null)
    setOpen(false)
    setGrowthView(null)
    setProfileFriend(null)
    resetChat()
  }, [clearFriendListReturnState, pathname, currentUserId, resetChat])

  useEffect(() => {
    const openDock = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string; friend?: FriendDockUser; recordId?:string|null }>).detail
      if (detail?.action === 'fee-history') {
        if (!currentUserId) return
        event.preventDefault()
        feeOrigin.current=document.activeElement instanceof HTMLElement ? document.activeElement : null
        openFriendList('today')
        setFeeEntry({recordId:detail.recordId || null,token:++feeSeq.current})
        return
      }
      if (detail?.action === 'chat' && detail.friend) {
        openFriendList(null)
        void openChatRef.current(detail.friend)
      } else if (detail?.action === 'growth-new-life') openFriendList('new-life')
      else if (detail?.action === 'contacts') openFriendList(null, 'contacts')
      else if (!detail?.action || detail.action === 'chat-list') openFriendList(null)
      else openFriendList('today')
    }
    const closeFromOtherOverlay = () => closeDock()
    const updateRemark = (event: Event) => {
      const detail = (event as CustomEvent<{ targetUserId?: string; remark?: string | null }>).detail
      if (!detail?.targetUserId) return
      const friendRemark = normalizeFriendRemark(detail.remark)
      const update = (items: FriendDockUser[]) => items.map((item) => item.id === detail.targetUserId
        ? {
            ...item,
            friendRemark,
            displayName: getFriendDisplayName({
              nickname: item.nickname,
              friendRemark,
              isFriendContext: item.relationshipStatus === undefined || item.relationshipStatus === 'FRIEND',
            }),
          }
        : item)
      for (const value of Object.values(contactRows.current)) if (value) value.rows=update(value.rows)
      for (const value of searchCache.current.values()) value.rows=update(value.rows)
      const updatedFriends = update(friendsRef.current)
      friendsRef.current = updatedFriends
      setFriends(updatedFriends)
      setSearchResults(update)
      setGroupFriends((groups) => Object.fromEntries(
        Object.entries(groups).map(([groupId, items]) => [groupId, update(items)]),
      ))
      setConversations((current) => current.map((conversation) => conversation.otherUser.id === detail.targetUserId
        ? {
            ...conversation,
            otherUser: {
              ...conversation.otherUser,
              friendRemark,
              displayName: getFriendDisplayName({ nickname: conversation.otherUser.nickname, friendRemark, isFriendContext: true }),
            },
          }
        : conversation))
      setChatFriend((current) => current && current.id === detail.targetUserId ? update([current])[0] : current)
      setProfileFriend((current) => current && current.id === detail.targetUserId ? update([current])[0] : current)
    }
    const refresh = (event?: Event) => {
      const detail = (event as CustomEvent<{ type?: string }> | undefined)?.detail
      if (detail?.type !== 'friends') {
        conversationUnreadEpoch.current++
        conversationStamp.current.dirty = true
        if (open && !growthView && !chatFriend && activeTab==='chat') void loadConversations(conversationRowsReady.current)
      }
      if (detail?.type !== 'messages' && detail?.type !== 'unread') {
        for (const stamp of Object.values(contactsStamp.current)) stamp.dirty = true
        dirtyGroupCache.current = true
        attemptedGroupLoads.current.clear()
        // Keep current results visually stable while invalidating old searches.
        searchEpoch.current++
        searchRequests.current.clear()
        for (const value of searchCache.current.values()) value.freshUntil=0
        if (open && !growthView && !chatFriend && activeTab==='contacts' && !isSearchMode) {
          void loadFriends(1,false,undefined,friendListReady,friendListViewMode==='alphabetical')
          if (friendListViewMode==='groups' && !refreshingFriendList) {
            dirtyGroupCache.current = false
            void refreshLoadedFriendGroups()
          }
        }
      }
    }
    const refreshFromRealtime = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; changed?: string[]; source?: string }>).detail
      const changed = detail?.changed || []
      if (detail?.source==='fallback') { refresh(); return }
      if (changed.includes('friend-request')) refresh(new CustomEvent('friend-dock:refresh',{detail:{type:'friends'}}))
      if (changed.includes('message') || detail?.type==='notification-changed') refresh(new CustomEvent('friend-dock:refresh',{detail:{type:'messages'}}))
    }
    window.addEventListener('friend-dock:open', openDock)
    window.addEventListener('friend-dock:close', closeFromOtherOverlay)
    window.addEventListener('friend-remark:updated', updateRemark)
    window.addEventListener('friend-dock:refresh', refresh)
    window.addEventListener('realtime:event', refreshFromRealtime)
    const channel = 'BroadcastChannel' in window
      ? new BroadcastChannel(`eason-private-sync:${currentUserId}`)
      : null
    if (channel) {
      channel.onmessage = (event) => {
        if (event.data?.userId !== currentUserId) return
        const type=event.data?.type
        if (type==='messages' || type==='friends' || type==='unread') refresh(new CustomEvent('friend-dock:refresh',{detail:{type}}))
      }
    }
    return () => {
      channel?.close()
      window.removeEventListener('friend-dock:open', openDock)
      window.removeEventListener('friend-dock:close', closeFromOtherOverlay)
      window.removeEventListener('friend-remark:updated', updateRemark)
      window.removeEventListener('friend-dock:refresh', refresh)
      window.removeEventListener('realtime:event', refreshFromRealtime)
    }
  }, [activeTab, currentUserId, open, chatFriend, friendListReady, friendListViewMode, growthView, isSearchMode, loadConversations, loadFriends, openFriendList, closeDock, refreshingFriendList, refreshLoadedFriendGroups])

  useEffect(() => {
    if (!open || !isMobileDrawer) return
    let frame = 0
    const update = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        const visualViewport = window.visualViewport
        setViewport({
          height: visualViewport?.height || window.innerHeight,
          top: visualViewport?.offsetTop || 0,
        })
      })
    }
    update()
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      window.cancelAnimationFrame(frame)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [open, isMobileDrawer])

  useEffect(() => {
    if (!open) return undefined
    let frame = 0
    frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current
      const body = panel?.querySelector<HTMLElement>('.friend-dock-body')
      const list = panel?.querySelector<HTMLElement>('.friend-swipe-pane:not([inert]) .friend-dock-list, .friend-swipe-pane:not([inert]) .growth-panel, .friend-chat-messages')
      if (!panel || !body) {
        recordFriendDockDiag('body-collapsed', {
          supportsDvh: cssSupport.dvh,
          supportsMin: cssSupport.min,
          viewportHeight: viewport.height,
        })
        return
      }
      const panelRect = panel.getBoundingClientRect()
      const bodyRect = body.getBoundingClientRect()
      const listRect = list?.getBoundingClientRect()
      const detail = {
        panelHeight: Math.round(panelRect.height),
        bodyHeight: Math.round(bodyRect.height),
        listHeight: listRect ? Math.round(listRect.height) : undefined,
        viewportWidth: window.innerWidth,
        viewportHeight: viewport.height || window.innerHeight,
        devicePixelRatio: window.devicePixelRatio,
        supportsDvh: cssSupport.dvh,
        supportsSvh: cssSupport.svh,
        supportsMin: cssSupport.min,
        supportsColorMix: cssSupport.colorMix,
        supportsVisualViewport: cssSupport.visualViewport,
      }
      recordFriendDockDiag('measure', detail)
      if (panelRect.height <= 1 || bodyRect.height <= 1) {
        recordFriendDockDiag('body-collapsed', detail)
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, viewport.height, cssSupport.dvh, cssSupport.svh, cssSupport.min, cssSupport.colorMix, cssSupport.visualViewport, activeTab, chatFriend])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (profileFriend) {
        setProfileFriend(null)
        return
      }
      if (friendGroupDialog) {
        closeFriendGroupDialog()
        return
      }
      if (deleteChatTarget) {
        if (!deletingChatId) setDeleteChatTarget(null)
        return
      }
      if (deleteFriendGroupTarget) {
        if (!deletingFriendGroupId) setDeleteFriendGroupTarget(null)
        return
      }
      closeDock()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const scrubRevokedQuote = useCallback((message: Message): Message => {
    if (recalledTargets.current.has(message.id)) {
      return { ...message, content: '', recalled: true, quotable: false, stickerId: null, stickerUrl: null, postShare: null, materialShare: null, quote: undefined }
    }
    if (message.quote?.available && recalledTargets.current.has(message.quote.targetMessageId)) {
      return { ...message, quote: unavailableDirectQuote }
    }
    return message
  }, [])

  const applyRecall = useCallback((ids: readonly string[]) => {
    if (!ids.length) return
    ids.forEach(id => recalledTargets.current.add(id))
    setMessages(current => current.map(scrubRevokedQuote))
    setQuoteDraft(current => current && ids.includes(current.targetMessageId)
      ? { ...current, preview: unavailableDirectQuote } : current)
  }, [scrubRevokedQuote])

  const applyQuoteReceipts = useCallback((value: unknown) => {
    if (!Array.isArray(value)) return
    const receipts = new Map((value as QuoteReceipt[]).map(item => [item.messageId, item.quote]))
    if (receipts.size) setMessages(current => current.map(message => {
      const quote = receipts.get(message.id)
      return quote ? scrubRevokedQuote({ ...message, quote }) : message
    }))
  }, [scrubRevokedQuote])

  const mergeMessages = useCallback((incoming: Message[], peerLastReadAt?: string | null, history = false, peerLastReadSequence?: string) => {
    applyRecall(incoming.filter(message => message.recalled).map(message => message.id))
    let appendedIncoming = false
    setMessages((current) => {
      const byId = new Map(current.map((message) => [message.id, message]))
      incoming.forEach((message) => {
        const duplicate = [...byId.values()].find((item) =>
          item.id === message.id
          || Boolean(item.clientMessageId && message.clientMessageId && item.clientMessageId === message.clientMessageId))
        if (duplicate) byId.delete(duplicate.id)
        if (!duplicate && message.senderId !== currentUserId) appendedIncoming = true
        const readAt = message.readAt || duplicate?.readAt || null
        byId.set(message.id, scrubRevokedQuote({ ...message, readAt, status: readAt ? 'READ' : 'SENT' }))
      })
      const peerRead = peerLastReadAt ? new Date(peerLastReadAt).getTime() : 0
      return [...byId.values()]
        .map((message) => message.senderId === currentUserId && peerLastReadAt && (message.sequence
          ? Boolean(peerLastReadSequence && compareDirectSequence(peerLastReadSequence, message.sequence) >= 0)
          : peerRead >= new Date(message.createdAt).getTime())
          ? { ...message, readAt: peerLastReadAt || message.readAt, status: 'READ' as const }
          : message)
        .sort(compareMessages)
    })
    if (appendedIncoming && !history) {
      if (nearBottomRef.current) window.requestAnimationFrame(() => scrollToBottom('smooth'))
      else setNewMessageNotice(true)
    }
  }, [applyRecall, currentUserId, scrubRevokedQuote])

  function blurComposerForStickerSend() {
    composerFocusIntentRef.current = false
    stickerSendFocusGuardRef.current = true
    messageInputRef.current?.blur()
  }

  function settleStickerSendFocus() {
    if (!stickerSendFocusGuardRef.current) return
    messageInputRef.current?.blur()
    // The picker is inline rather than a focus-managed dialog, but removing it
    // and committing the optimistic message still causes a render boundary.
    // Re-check on the next frame so that no late browser/UI-library focus can
    // reopen the mobile keyboard. A real user focus clears the guard first.
    window.requestAnimationFrame(() => {
      if (!stickerSendFocusGuardRef.current) return
      messageInputRef.current?.blur()
      scrollToBottom('smooth')
      stickerSendFocusGuardRef.current = false
    })
  }

  const markConversationRead = useCallback(async (id: string, messageId: string, menu = false) => {
    if (!id || !messageId || document.visibilityState === 'hidden') return
    const key = `${id}:${messageId}`
    if (pendingReadRef.current.has(key)) return
    pendingReadRef.current.add(key)
    if (menu) setReadingConversationId(id)
    const unreadEpoch = conversationUnreadEpoch.current
    try {
      const response = await fetch(`/api/direct-conversations/${id}/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(menu ? { messageId, intent: 'menu' } : { messageId }),
        cache: 'no-store',
      })
      const data = await response.json().catch(() => null)
      if (!viewerLiveRef.current) return
      if (!response.ok) {
        if (response.status === 401) window.dispatchEvent(new Event('activity-dock:auth-expired'))
        if (menu) setChatListError(data?.message || '暂时无法标为已读，请重试')
        return
      }
      // Never clear a row whose current preview is newer than the marker captured at the click.
      // The server count is authoritative and can be non-zero if another message arrived in flight.
      const snapshotStillCurrent = unreadEpoch === conversationUnreadEpoch.current
      conversationUnreadEpoch.current++
      conversationStamp.current.dirty = true
      const remaining = data?.unreadCount
      if (snapshotStillCurrent && typeof remaining === 'number' && Number.isSafeInteger(remaining) && remaining >= 0) {
        const updateFriend = (friend: FriendDockUser) => friend.conversationId === id && friend.lastMessage?.id === messageId
          ? { ...friend, unreadCount: remaining } : friend
        setFriends((current) => current.map(updateFriend))
        setGroupFriends((current) => Object.fromEntries(
          Object.entries(current).map(([groupId, items]) => [groupId, items.map(updateFriend)]),
        ))
        setConversations((current) => current.map((conversation) => conversation.id === id && conversation.latestMessage?.id === messageId
          ? { ...conversation, unreadCount: remaining } : conversation).sort((a, b) => compareActionableConversationOrder(conversationRank(a), conversationRank(b))))
      }
      notifyClients('unread')
      if (menu || typeof remaining !== 'number') void loadConversations(true)
    } catch {
      if (menu && viewerLiveRef.current) setChatListError('网络异常，无法标为已读，请重试')
    } finally {
      pendingReadRef.current.delete(key)
      if (menu && viewerLiveRef.current) setReadingConversationId((current) => current === id ? null : current)
    }
  }, [loadConversations, notifyClients])

  const syncOpenConversation = useCallback(async (id: string, forceRefresh = false) => {
    if (!id || document.visibilityState === 'hidden') return
    const chatSession = chatSessionRef.current
    const requestVersion = ++liveSyncVersion.current
    const controller = new AbortController()
    try {
      const params = new URLSearchParams({ order: 'commit' })
      if (!forceRefresh && cursorRef.current) params.set('after', cursorRef.current)
      const draftTarget = quoteDraftRef.current?.targetMessageId
      if (draftTarget) params.set('quoteTarget', draftTarget)
      const quoteIds = [...quoteHistory.current].reverse().flatMap(message => message.quote && directMessageReferenceId(message.id) ? [message.id] : []).slice(0, 100)
      for (const quoteId of quoteIds) {
        if (params.toString().length + quoteId.length > 4200) break
        params.append('quoteReply', quoteId)
      }
      // A bounded refresh cannot attest an arbitrarily large history. Do not
      // retain excerpts beyond the set it can verify together.
      const verifiedRows = new Set(params.getAll('quoteReply'))
      if (quoteHistory.current.some(message => message.quote?.available && directMessageReferenceId(message.id) && !verifiedRows.has(message.id))) {
        setMessages(current => current.map(message => message.quote?.available && directMessageReferenceId(message.id) && !verifiedRows.has(message.id)
          ? { ...message, quote: unavailableDirectQuote } : message))
      }
      const response = await fetch(`/api/direct-conversations/${id}/messages?${params}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) return
      const data = await response.json()
      if (chatSession !== chatSessionRef.current || requestVersion !== liveSyncVersion.current) return
      mergeMessages(Array.isArray(data.messages) ? data.messages : [], data.peerLastReadAt, false, data.peerLastReadSequence)
      applyQuoteReceipts(data.quoteReceipts)
      if (draftTarget && data.quoteTarget && data.quoteTarget.available === false) {
        setQuoteDraft(current => current?.targetMessageId === draftTarget ? { ...current, preview: unavailableDirectQuote } : current)
      }
      if (data.cursor && directCursorAdvances(cursorRef.current, data.cursor)) cursorRef.current = data.cursor
      if (Array.isArray(data.messages) && data.messages.some((message: Message) => message.senderId !== currentUserId)) {
        const lastVisibleMessage = data.messages[data.messages.length - 1] as Message | undefined
        if (lastVisibleMessage) await markConversationRead(id, lastVisibleMessage.id)
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) console.warn('[friend-dock.realtime-sync]', error)
    } finally {
      controller.abort()
    }
  }, [applyQuoteReceipts, currentUserId, markConversationRead, mergeMessages])

  useEffect(() => {
    if (!open || !conversationId) return
    const onRealtimeEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; changed?: string[]; conversationIds?: string[]; source?: string; recalledMessageIds?: string[]; initial?: boolean }>).detail
      const changed = detail?.changed || []
      const matchesConversation = !detail?.conversationIds?.length || detail.conversationIds.includes(conversationId)
      if (!matchesConversation) return
      if (detail?.recalledMessageIds?.length) {
        applyRecall(detail.recalledMessageIds)
        void syncOpenConversation(conversationId)
      } else if (detail?.source === 'fallback' || detail?.type === 'notification-changed' || changed.includes('message')) {
        // Retain the existing bounded legacy sync when the publisher had no precise recall IDs.
        void syncOpenConversation(conversationId, true)
      } else if (detail?.initial && (quoteDraftRef.current || quoteHistory.current.some(message => message.quote))) {
        void syncOpenConversation(conversationId)
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && (quoteDraftRef.current || quoteHistory.current.some(message => message.quote))) void syncOpenConversation(conversationId)
    }
    window.addEventListener('realtime:event', onRealtimeEvent)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('realtime:event', onRealtimeEvent)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [applyRecall, conversationId, open, syncOpenConversation])

  useEffect(() => {
    if (!open || !chatFriend) return undefined
    const updateClock = () => setRecallClock(Date.now())
    updateClock()
    const timer = window.setInterval(updateClock, 1000)
    return () => window.clearInterval(timer)
  }, [chatFriend, open])

  function consumeBackdropEvent(event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  function handleBackdropPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!consumeBackdropEvent(event)) return
    // Keep the backdrop mounted through the browser's compatibility click.
    // If that click is suppressed by preventDefault, this fallback still closes it.
    backdropCloseTimerRef.current = window.setTimeout(closeDock, 0)
  }

  function handleBackdropClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (!consumeBackdropEvent(event)) return
    closeDock()
  }

  function leaveChat() {
    resetChat()
  }

  function clearChatHistory() {
    if (!conversationId || !chatFriend || clearingChat || deletingChatId) return
    const existing = conversations.find((conversation) => conversation.id === conversationId)
    setDeleteChatTarget(existing || {
      id: conversationId,
      lastMessageAt: null,
      pinnedAt: null,
      otherUser: chatFriend,
      latestMessage: null,
      unreadCount: 0,
    })
    setChatActionsOpen(false)
  }

  async function deleteConversation(target: ConversationSummary) {
    if (deletingChatId) return
    const requestSession = chatSessionRef.current
    const isOpenConversation = target.id === conversationId
    setDeletingChatId(target.id)
    if (isOpenConversation) {
      setClearingChat(true)
      setSending(false)
      setLoadingOlder(false)
    }
    setError('')
    try {
      // The existing clear endpoint persists a per-user clearedAt marker. It
      // never deletes the shared DirectMessage rows, so the other participant
      // keeps their history and a newer message can recreate this list item.
      const response = await fetch(`/api/direct-conversations/${target.id}/clear`, { method: 'POST', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.message || '删除聊天记录失败')
        return
      }
      setConversations((current) => current.filter((conversation) => conversation.id !== target.id))
      setFriends((current) => {
        const next = current.map((friend) => friend.conversationId === target.id
          ? { ...friend, lastMessage: null, lastMessageAt: null, unreadCount: 0 }
          : friend)
        friendsRef.current = next
        return next
      })
      setGroupFriends((current) => Object.fromEntries(
        Object.entries(current).map(([groupId, items]) => [
          groupId,
          items.map((friend) => friend.conversationId === target.id
            ? { ...friend, lastMessage: null, lastMessageAt: null, unreadCount: 0 }
            : friend),
        ]),
      ))
      if (isOpenConversation && requestSession === chatSessionRef.current) {
        // Late history or anchor responses must not bring back cleared private excerpts.
        chatSessionRef.current++
        sendingMessageIdsRef.current.clear()
        resetQuoteState()
        setMessages([])
        setHasOlderMessages(false)
        setNewMessageNotice(false)
        cursorRef.current = ''
        beforeCursorRef.current = ''
        setChatActionsOpen(false)
      }
      setDeleteChatTarget(null)
      notifyClients('messages')
    } catch (clearError) {
      setError(clearError instanceof Error ? clearError.message : '删除聊天记录失败')
    } finally {
      setDeletingChatId(null)
      if (isOpenConversation) setClearingChat(false)
    }
  }

  async function openChat(friend: FriendDockUser, existingConversationId?: string) {
    resetQuoteState()
    const chatSession = ++chatSessionRef.current
    if (activeTab === 'contacts') saveFriendListReturnState(friend.id)
    else chatListScrollTopRef.current = chatListRef.current?.scrollTop || chatListScrollTopRef.current
    initialChatBottomRef.current = null
    setError('')
    setProfileFriend(null)
    let nextConversationId = existingConversationId || ''
    if (!nextConversationId) {
      const response = await fetch('/api/direct-conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUid: friend.uid }),
      })
      const data = await response.json().catch(() => ({}))
      if (chatSession !== chatSessionRef.current) return
      if (!response.ok) {
        clearFriendListReturnState()
        setError(data.message || '无法打开会话')
        return
      }
      nextConversationId = data.conversation.id as string
    }
    setChatFriend(friend)
    if (activeTab === 'contacts') friendListRestorePendingRef.current = true
    setChatActionsOpen(false)
    setConversationId(nextConversationId)
    setMessages([])
    setChatRelation(null)
    cursorRef.current = ''
    beforeCursorRef.current = ''
    const messagesResponse = await fetch(`/api/direct-conversations/${nextConversationId}/messages?order=commit`, { cache: 'no-store' })
    const messagesData = await messagesResponse.json().catch(() => ({}))
    if (chatSession !== chatSessionRef.current) return
    if (!messagesResponse.ok) {
      setError(messagesData.message || '消息加载失败')
      return
    }
    const initial = Array.isArray(messagesData.messages) ? messagesData.messages as Message[] : []
    setChatRelation(messagesData.relation && typeof messagesData.relation === 'object' ? messagesData.relation as ChatRelation : null)
    if (initial.length) initialChatBottomRef.current = { session: chatSession, conversationId: nextConversationId }
    setMessages(initial.map((message) => scrubRevokedQuote({ ...message, status: message.readAt ? 'READ' : 'SENT' })))
    applyRecall(initial.filter(message => message.recalled).map(message => message.id))
    cursorRef.current = messagesData.cursor || ''
    beforeCursorRef.current = messagesData.beforeCursor || ''
    setHasOlderMessages(Boolean(messagesData.hasOlder))
    const lastVisibleMessage = initial[initial.length - 1]
    if (lastVisibleMessage) void markConversationRead(nextConversationId, lastVisibleMessage.id).catch(() => undefined)
  }

  // Keep the event listener stable while still invoking the latest chat
  // closure (which contains the current conversation/session state).
  openChatRef.current = openChat

  function promoteFriendConversation(id: string, message: Message) {
    setFriends((current) => {
      const index = current.findIndex((friend) => friend.conversationId === id)
      if (index < 0) return current
      const friend = current[index]
      const updated = {
        ...friend,
        lastMessageAt: message.createdAt,
        lastMessage: {
          id: message.id,
          content: message.content,
          createdAt: message.createdAt,
          senderId: message.senderId,
          type: message.type || (message.stickerId ? 'STICKER' : 'TEXT'),
        },
      }
      const next = [updated, ...current.slice(0, index), ...current.slice(index + 1)]
      friendsRef.current = next
      return next
    })
  }

  async function sendMessage(input: { content: string; clientMessageId: string; source: ComposerSendSource; optimisticId?: string; stickerId?: string; stickerUrl?: string | null; quoteDraft?: DirectQuoteDraft | null }) {
    if (input.source === 'sticker') blurComposerForStickerSend()
    if (!conversationId || clearingChat || sendingMessageIdsRef.current.has(input.clientMessageId)) return false
    const chatSession = chatSessionRef.current
    sendingMessageIdsRef.current.add(input.clientMessageId)
    setSending(true)
    const optimisticId = input.optimisticId || `pending:${input.clientMessageId}`
    const optimistic: Message = {
      id: optimisticId,
      content: input.content,
      senderId: currentUserId,
      createdAt: new Date().toISOString(),
      clientMessageId: input.clientMessageId,
      readAt: null,
      status: 'SENDING',
      stickerId: input.stickerId || null,
      stickerUrl: input.stickerUrl || null,
      quote: input.quoteDraft?.preview,
      pendingQuoteId: input.quoteDraft?.targetMessageId,
    }
    setMessages((current) => current.some((item) => item.id === optimisticId)
      ? current.map((item) => item.id === optimisticId ? optimistic : item)
      : [...current, optimistic])
    window.requestAnimationFrame(() => scrollToBottom('smooth'))
    try {
      const response = await fetch(`/api/direct-conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: input.content,
          clientMessageId: input.clientMessageId,
          ...(input.stickerId ? { stickerId: input.stickerId } : {}),
          ...(input.quoteDraft ? { quoteMessageId: input.quoteDraft.targetMessageId } : {}),
        }),
      })
      let data: { success?: boolean; code?: string; error?: string; message?: Message | string } | null = null
      try {
        data = await response.json()
      } catch {
        throw new Error(response.ok ? '服务器返回格式异常，消息未确认发送' : `发送失败（HTTP ${response.status}）`)
      }
      if (chatSession !== chatSessionRef.current) return false
      if (!response.ok) {
        console.error('[friend-dock.send]', { status: response.status, response: data })
        const unavailable = data?.code === 'QUOTE_UNAVAILABLE'
        if (unavailable) setQuoteDraft(current => current && current.targetMessageId === input.quoteDraft?.targetMessageId
          ? { ...current, preview: unavailableDirectQuote } : current)
        setMessages((current) => current.map((message) => message.id === optimisticId ? {
          ...message, status: 'FAILED', ...(unavailable ? { quote: unavailableDirectQuote } : {}),
        } : message))
        setError(data?.error || (typeof data?.message === 'string' ? data.message : '') || `发送失败（HTTP ${response.status}），可点击消息重试`)
        return false
      }
      if (!data?.success || !data.message || typeof data.message === 'string' || !data.message.id) {
        throw new Error('服务器未返回有效消息，消息未确认发送')
      }
      mergeMessages([data.message])
      if (input.quoteDraft) setQuoteDraft(current => current?.targetMessageId === input.quoteDraft?.targetMessageId ? null : current)
      promoteFriendConversation(conversationId, data.message)
      notifyClients('messages')
      return true
    } catch (sendError) {
      console.error('[friend-dock.send]', sendError)
      if (chatSession !== chatSessionRef.current) return false
      setMessages((current) => current.map((message) => message.id === optimisticId ? { ...message, status: 'FAILED' } : message))
      setError(sendError instanceof TypeError
        ? '网络连接中断，消息未确认发送，可点击消息重试'
        : sendError instanceof Error ? sendError.message : '发送失败，可点击消息重试')
      return false
    } finally {
      sendingMessageIdsRef.current.delete(input.clientMessageId)
      if (chatSession === chatSessionRef.current) setSending(sendingMessageIdsRef.current.size > 0)
      if (input.source === 'sticker') settleStickerSendFocus()
    }
  }

  function sendSticker(sticker: PickerSticker) {
    if (!conversationId || clearingChat || sending || sendingMessageIdsRef.current.size > 0) return
    // Blur before closing the picker. Do not clear `content`: the sticker is
    // independent of any unsent draft already in the textarea.
    blurComposerForStickerSend()
    setError('')
    setPendingSticker(sticker)
    setPickerOpen(false)
    settleStickerSendFocus()
    let clientMessageId = ''
    try {
      clientMessageId = createMessageId()
    } catch (messageIdError) {
      console.error('[friend-dock.message-id]', messageIdError)
      setError('发送失败，请稍后重试')
      return
    }
    void sendMessage({ content: '', clientMessageId, source: 'sticker', stickerId: sticker.id, stickerUrl: sticker.url, quoteDraft }).then((success) => {
      if (success) setPendingSticker((current) => current?.id === sticker.id ? null : current)
    })
  }

  function quoteCandidate(message: Message) {
    if (message.recalled || message.quotable === false || message.status === 'FAILED' || message.status === 'SENDING' ||
      !directMessageReferenceId(message.id) || (message.type === 'STICKER' && !message.stickerUrl) || (message.type === 'POST_SHARE' && !message.postShare?.available) ||
      (message.type === 'MATERIAL_SHARE' && !message.materialShare?.available)) return null
    return summarizeDirectQuote(message.type, message.content)
  }

  function beginQuote(message: Message) {
    const summary = quoteCandidate(message)
    if (!summary) return
    dismissQuoteMenu()
    setError('')
    setQuoteDraft({ targetMessageId: message.id, preview: { available: true, targetMessageId: message.id, summary, senderId: message.senderId } })
    messageInputRef.current?.focus({ preventScroll: true })
  }

  function quoteSender(senderId: string) {
    if (senderId === currentUserId) return '你'
    return chatFriend ? getFriendDisplayName({ nickname: chatFriend.nickname, friendRemark: chatFriend.friendRemark, isFriendContext: true }) : '对方'
  }

  function focusQuoteAnchor(targetId: string) {
    const list = messageListRef.current
    const element = list && Array.from(list.querySelectorAll<HTMLElement>('[data-direct-message-id]'))
      .find(row => row.dataset.directMessageId === targetId)
    if (!list || !element) return false
    list.scrollTo({ top: Math.max(0, list.scrollTop + element.getBoundingClientRect().top - list.getBoundingClientRect().top
      - (list.clientHeight - element.offsetHeight) / 2), behavior: 'instant' })
    setHighlightedQuoteAnchor(targetId)
    return true
  }

  useLayoutEffect(() => {
    if (!quoteAnchorJump) return
    focusQuoteAnchor(quoteAnchorJump)
    setQuoteAnchorJump('')
  }, [quoteAnchorJump])

  useEffect(() => {
    if (!highlightedQuoteAnchor) return
    const timeout = window.setTimeout(() => setHighlightedQuoteAnchor(''), 2200)
    return () => window.clearTimeout(timeout)
  }, [highlightedQuoteAnchor])

  async function jumpToQuote(targetId: string) {
    if (!conversationId || recalledTargets.current.has(targetId)) return
    const version = ++quoteJumpVersion.current
    const chatSession = chatSessionRef.current
    if (focusQuoteAnchor(targetId)) return
    try {
      const response = await fetch(`/api/direct-conversations/${conversationId}/messages?order=commit&anchor=${encodeURIComponent(targetId)}`, { cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (chatSession !== chatSessionRef.current || version !== quoteJumpVersion.current || recalledTargets.current.has(targetId)) return
      if (response.status === 404) {
        setMessages(current => current.map(message => message.quote?.available && message.quote.targetMessageId === targetId
          ? { ...message, quote: unavailableDirectQuote } : message))
        setQuoteDraft(current => current?.targetMessageId === targetId ? { ...current, preview: unavailableDirectQuote } : current)
        setError('原消息已不可用')
        return
      }
      if (!response.ok || data.anchorMessageId !== targetId || !Array.isArray(data.messages) ||
        !data.messages.some((row: Message) => row.id === targetId && !row.recalled)) {
        setError('原消息暂时无法加载，请重试')
        return
      }
      const rows = data.messages as Message[]
      const currentEarliest = quoteHistory.current[0]
      if (currentEarliest && compareMessages(rows[rows.length - 1], currentEarliest) < 0) {
        setQuoteWindow({ beginning: rows[0].id, ending: rows[rows.length - 1].id })
      }
      // This window is not a regular history page: keep the two normal cursors.
      mergeMessages(rows, data.peerLastReadAt, true, data.peerLastReadSequence)
      setQuoteAnchorJump(targetId)
    } catch {
      if (chatSession === chatSessionRef.current && version === quoteJumpVersion.current) setError('原消息暂时无法加载，请重试')
    }
  }

  async function recallMessage(message: Message) {
    if (!conversationId || recallingMessageId || message.recalled) return
    const decision = canRecallDirectMessage({
      senderId: message.senderId,
      createdAt: new Date(message.createdAt),
      isDeleted: Boolean(message.recalled),
      type: message.type,
      clientMessageId: message.clientMessageId,
    }, currentUserId, new Date())
    if (!decision.ok) {
      setError(decision.code === 'NOT_SENDER'
        ? '只能撤回自己发送的消息'
        : decision.code === 'NOT_RECALLABLE'
          ? '该消息不可撤回'
          : '消息发送已超过1分钟，无法撤回')
      return
    }
    const chatSession = chatSessionRef.current
    setRecallingMessageId(message.id)
    setError('')
    try {
      const response = await fetch(`/api/direct-conversations/${conversationId}/messages/${encodeURIComponent(message.id)}/recall`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      })
      const data = await response.json().catch(() => ({})) as { message?: string; error?: string }
      if (chatSession !== chatSessionRef.current) return
      if (!response.ok) {
        setError(data.message || data.error || '消息撤回失败，请稍后重试')
        return
      }
      applyRecall([message.id])
      setConversations((current) => current.map((conversation) => conversation.id === conversationId && conversation.latestMessage?.id === message.id
        ? {
            ...conversation,
            latestMessage: { ...conversation.latestMessage, content: '', preview: RECALLED_DIRECT_MESSAGE_TEXT, recalled: true },
          }
        : conversation))
      notifyClients('messages')
    } catch (recallError) {
      if (chatSession !== chatSessionRef.current) return
      setError(recallError instanceof TypeError ? '网络连接中断，请重试' : '消息撤回失败，请稍后重试')
    } finally {
      if (chatSession === chatSessionRef.current) setRecallingMessageId(null)
    }
  }

  function submitMessage(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (sending || clearingChat || sendingMessageIdsRef.current.size > 0) return
    setError('')
    let clientMessageId = ''
    try {
      clientMessageId = createMessageId()
    } catch (messageIdError) {
      console.error('[friend-dock.message-id]', messageIdError)
      setError('发送失败，请稍后重试')
      return
    }
    if (pendingSticker) {
      const sticker = pendingSticker
      void sendMessage({ content: '', clientMessageId, source: 'sticker', stickerId: sticker.id, stickerUrl: sticker.url, quoteDraft }).then((success) => {
        if (success) setPendingSticker((current) => current?.id === sticker.id ? null : current)
      })
      return
    }
    const trimmed = content.trim()
    if (!trimmed) return
    void sendMessage({ content: trimmed, clientMessageId, source: 'text', quoteDraft }).then((success) => {
      if (success) setContent((current) => current.trim() === trimmed ? '' : current)
    })
  }

  useLayoutEffect(() => {
    // Pin new chat history before paint; read ACK may take arbitrarily long.
    const pending = initialChatBottomRef.current
    if (!pending) return
    if (pending.session !== chatSessionRef.current || pending.conversationId !== conversationId) {
      initialChatBottomRef.current = null
      return
    }
    const list = messageListRef.current
    if (!list || !messages.length) return
    initialChatBottomRef.current = null
    list.scrollTop = list.scrollHeight
    nearBottomRef.current = true
    setNewMessageNotice(false)
  }, [conversationId, messages])

  useLayoutEffect(() => {
    const anchor = olderHistoryAnchorRef.current
    if (!anchor) return
    olderHistoryAnchorRef.current = null
    const list = messageListRef.current
    if (!list || list !== anchor.pane) return
    const row = Array.from(list.querySelectorAll<HTMLElement>('[data-direct-message-id]'))
      .find(element => element.dataset.directMessageId === anchor.rowId)
    if (row) {
      const newOffset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
      list.scrollTop += newOffset - anchor.offset
    } else {
      list.scrollTop = anchor.previousTop + Math.max(0, list.scrollHeight - anchor.previousHeight)
    }
  }, [messages])

  async function loadOlderMessages() {
    if (!conversationId || !beforeCursorRef.current || loadingOlder) return
    const chatSession = chatSessionRef.current
    setLoadingOlder(true)
    const response = await fetch(`/api/direct-conversations/${conversationId}/messages?order=commit&before=${encodeURIComponent(beforeCursorRef.current)}`, { cache: 'no-store' })
    const data = await response.json().catch(() => ({}))
    setLoadingOlder(false)
    if (chatSession !== chatSessionRef.current) return
    if (!response.ok) {
      setError(data.message || '更早消息加载失败')
      return
    }
    const incoming = Array.isArray(data.messages) ? data.messages as Message[] : []
    const list = messageListRef.current
    if (list && incoming.length) {
      const viewportTop = list.getBoundingClientRect().top
      const row = Array.from(list.querySelectorAll<HTMLElement>('[data-direct-message-id]'))
        .find(element => element.getBoundingClientRect().bottom > viewportTop)
      olderHistoryAnchorRef.current = { pane: list, rowId: row?.dataset.directMessageId,
        offset: row ? row.getBoundingClientRect().top - viewportTop : 0,
        previousTop: list.scrollTop, previousHeight: list.scrollHeight }
    }
    mergeMessages(incoming, data.peerLastReadAt, true, data.peerLastReadSequence)
    beforeCursorRef.current = data.beforeCursor || beforeCursorRef.current
    setHasOlderMessages(Boolean(data.hasOlder))
  }

  async function followFriendToRoom(friend: FriendDockUser) {
    const presence = friend.undercoverPresence
    if (!presence || presence.status !== 'WAITING' || !presence.canJoin) return
    setError('')
    let password = ''
    if (presence.requiresPassword) {
      const prompted = window.prompt(`输入「${getFriendDisplayName({ nickname: friend.nickname, friendRemark: friend.friendRemark, isFriendContext: true })}」的房间密码以加入`) as string | null
      if (prompted === null) return
      password = prompted
    }
    try {
      const response = await fetch('/api/entertainment/undercover-star/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: presence.roomCode, password }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error || data.message || '加入好友房间失败')
        return
      }
      // 加入成功后直接进入卧底巨星大厅；客户端会自动恢复 activeRoom。
      router.push('/games/undercover-star')
    } catch (followError) {
      setError(followError instanceof Error ? followError.message : '加入好友房间失败')
    }
  }

  function updateFriendRelationship(friendId: string, relationshipStatus: RelationshipStatus, quickRelation?: QuickRelation) {
    const update = (items: FriendDockUser[]) => items.map((item) => item.id === friendId
      ? {
          ...item,
          relationshipStatus,
          quickRelation: quickRelation ?? item.quickRelation,
          requestId: relationshipStatus === 'INCOMING_PENDING' ? item.requestId || null : null,
        }
      : item)
    setFriends((current) => {
      const next = update(current)
      friendsRef.current = next
      return next
    })
    setSearchResults(update)
    setProfileFriend((current) => current && current.id === friendId
      ? { ...update([current])[0], relationshipStatus }
      : current)
  }

  async function decideRequest(friend: FriendDockUser, action: 'accept' | 'reject') {
    if (!friend.requestId) return
    const response = await fetch(`/api/friends/requests/${friend.requestId}/${action}`, { method: 'POST' })
    if (!response.ok) {
      const data = await response.json().catch(() => ({}))
      setError(data.message || '好友申请处理失败')
      return
    }
    updateFriendRelationship(friend.id, action === 'accept' ? 'FRIEND' : 'NONE')
    notifyClients('friends')
  }

  function scrollToBottom(behavior: ScrollBehavior) {
    messageListRef.current?.scrollTo({ top: messageListRef.current.scrollHeight, behavior })
    nearBottomRef.current = true
    setNewMessageNotice(false)
  }

  const visibleUsers = isSearchMode ? searchResults : friends
  const alphabeticalFriendSections = useMemo(() => groupFriendsByLetter(
    friends,
    (friend) => getFriendDisplayName({
      nickname: friend.nickname,
      friendRemark: friend.friendRemark,
      isFriendContext: friend.relationshipStatus === undefined || friend.relationshipStatus === 'FRIEND',
    }),
  ), [friends])
  const showAlphabetIndex = !isSearchMode && friendListViewMode === 'alphabetical' && friendListReady && alphabeticalFriendSections.length > 0
  const alphabeticalLetters = useMemo(
    () => alphabeticalFriendSections.map((section) => section.letter),
    [alphabeticalFriendSections],
  )
  const scrollToAlphabetLetter = useCallback((requestedLetter: FriendDirectoryLetter) => {
    const list = friendListRef.current
    const targetLetter = resolveFriendIndexTarget(requestedLetter, alphabeticalLetters)
    if (!list || !targetLetter) return
    const section = Array.from(list.querySelectorAll<HTMLElement>('[data-friend-section]'))
      .find((item) => item.dataset.friendSection === targetLetter)
    if (!section) return
    const listRect = list.getBoundingClientRect()
    const sectionRect = section.getBoundingClientRect()
    list.scrollTo({
      top: Math.max(0, list.scrollTop + sectionRect.top - listRect.top),
      left: 0,
      behavior: 'auto',
    })
    setActiveAlphabetLetter(targetLetter)
  }, [alphabeticalLetters])
  const groupedFriendSections = useMemo<Array<FriendGroup & { friends: FriendDockUser[] }>>(() => [
    {
      id: UNGROUPED_FRIEND_GROUP_ID,
      name: '未分组',
      sortOrder: -1,
      count: ungroupedCount,
      friends: groupFriends[UNGROUPED_FRIEND_GROUP_ID] || [],
    },
    ...friendGroups.map((group) => ({
      ...group,
      friends: groupFriends[group.id] || [],
    })),
  ], [friendGroups, groupFriends, ungroupedCount])
  const groupedMessages = useMemo(() => groupMessages(messages), [messages])
  const panelFallbackHeight = isMobileDrawer ? getFriendDockPanelHeight(viewport.height) : 0
  const panelStyle = {
    '--friend-dock-viewport-top': `${viewport.top}px`,
    ...(viewport.height > 0
      ? {
        '--friend-dock-viewport-height': `${viewport.height}px`,
        ...(panelFallbackHeight > 0
          ? { height: `${panelFallbackHeight}px`, maxHeight: `${panelFallbackHeight}px` }
          : {}),
      }
      : {}),
  } as React.CSSProperties
  const overlay = open && typeof document !== 'undefined' ? createPortal(
    <div className="friend-dock-modal-root">
      {isMobileDrawer ? (
        <div
          className="friend-dock-backdrop"
          aria-hidden="true"
          onPointerDown={consumeBackdropEvent}
          onPointerUp={handleBackdropPointerUp}
          onClick={handleBackdropClick}
        />
      ) : null}
      <section
        ref={panelRef}
        className={`friend-dock-panel ${chatFriend ? 'is-chat' : 'is-list'}`}
        style={panelStyle}
        data-scroll-boundary={isMobileDrawer || hasCoarsePrimaryPointer ? "modal" : "panel"}
        data-freeze-background-document={isMobileDrawer || hasCoarsePrimaryPointer ? "" : undefined}
        aria-label="活跃症"
        onAnimationStart={() => recordFriendDockDiag('animation-start')}
        onAnimationEnd={() => recordFriendDockDiag('animation-end')}
      >
        <header className="friend-dock-header">
          {chatFriend ? (
            <>
              <button type="button" onClick={leaveChat} aria-label="返回好友列表">←</button>
              <button type="button" className="friend-dock-chat-person" onClick={() => setProfileFriend(chatFriend)}>
                <SafeAvatar uid={chatFriend.uid} src={profileImageUrl(chatFriend.profile?.avatarUrl || chatFriend.avatarUrl)} name={getFriendDisplayName({ nickname: chatFriend.nickname, friendRemark: chatFriend.friendRemark, isFriendContext: true })} className="h-8 w-8 shrink-0 rounded-full" frameOutset={4} />
                <span className="friend-dock-chat-person-copy"><strong><UserDisplayName name={getFriendDisplayName({ nickname: chatFriend.nickname, friendRemark: chatFriend.friendRemark, isFriendContext: true })} uid={chatFriend.uid} badges={chatFriend.equippedBadges} badge={chatFriend.equippedBadge} badgePresentation="summary" compact /></strong><small>{chatFriend.isOnline ? '在线' : chatFriend.levelName}</small></span>
              </button>
            </>
          ) : <strong className="friend-dock-title">活跃症</strong>}
          {!chatFriend && !growthView ? <span className="friend-dock-count">{friendTotal}个病友</span> : null}
          <div className="friend-dock-header-actions">
            {chatFriend ? (
              <div className="friend-dock-chat-actions">
                <button
                  type="button"
                  onClick={() => setChatActionsOpen((value) => !value)}
                  aria-label="私信更多操作"
                  aria-haspopup="menu"
                  aria-expanded={chatActionsOpen}
                  title="更多操作"
                >
                  ⋯
                </button>
                {chatActionsOpen ? (
                  <div className="friend-dock-chat-menu" role="menu">
                    <button type="button" role="menuitem" onClick={() => void clearChatHistory()} disabled={clearingChat}>
                      {clearingChat ? '删除中…' : '删除聊天记录'}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {!chatFriend ? (
              <Link
                className="friend-dock-notifications-link"
                href="/notifications"
                aria-label={notificationUnreadCount ? `通知中心，${notificationUnreadCount}条未读` : '通知中心'}
              >
                <span>通知中心</span>
                {notificationUnreadCount ? (
                  <b className="friend-dock-notification-badge">
                    {notificationUnreadCount > 99 ? '99+' : notificationUnreadCount}
                  </b>
                ) : null}
              </Link>
            ) : null}
            <button type="button" onClick={closeDock} aria-label="关闭活跃症窗口">×</button>
          </div>
        </header>

        <FriendDockBodyBoundary
          onRetry={() => {
            recordFriendDockDiag('retry')
            setError('')
            if (activeTab === 'contacts' && !chatFriend) {
              void loadFriends(1, false, undefined, false, friendListViewMode === 'alphabetical')
            } else {
              void loadConversations(true)
            }
          }}
        >
        <div className="friend-dock-body">
          {chatFriend ? (
            <div className="friend-chat-layout">
            <div
              ref={messageListRef}
              className="friend-chat-messages"
              role="region"
              aria-label="私信聊天记录"
              tabIndex={0}
              onScroll={(event) => {
                quoteMenu.cancelPress()
                const element = event.currentTarget
                nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
                if (nearBottomRef.current) setNewMessageNotice(false)
              }}
            >
              {hasOlderMessages ? <button type="button" className="friend-chat-load-older" disabled={loadingOlder} onClick={() => void loadOlderMessages()}>{loadingOlder ? '加载中…' : '加载更早消息'}</button> : null}
              {groupedMessages.map((group) => (
                <div key={group.label} className="friend-chat-day">
                  <div className="friend-chat-date">{group.label}</div>
                  {group.messages.map((message) => {
                    const mine = message.senderId === currentUserId
                    const recallNow = new Date(recallClock || Date.now())
                    const recallDecision = canRecallDirectMessage({
                      senderId: message.senderId,
                      createdAt: new Date(message.createdAt),
                      isDeleted: Boolean(message.recalled),
                      type: message.type,
                      clientMessageId: message.clientMessageId,
                    }, currentUserId, recallNow)
                    const canRecall = message.status !== 'SENDING'
                      && message.status !== 'FAILED'
                      && recallDecision.ok
                      && recallDecision.code === 'RECALLABLE'
                    const postShareCard = !message.recalled && message.type === 'POST_SHARE' ? message.postShare : null
                    const materialShareCard = !message.recalled && message.type === 'MATERIAL_SHARE' ? message.materialShare : null
                    const canQuote = Boolean(quoteCandidate(message))
                    const copyValue = message.type === 'STICKER' ? message.stickerUrl
                      : postShareCard?.available ? postShareCard.url
                      : materialShareCard?.available ? materialShareCard.url
                      : message.content
                    const copyLabel = message.stickerUrl || postShareCard?.available || materialShareCard?.available ? '复制链接' : '复制'
                    // 表情包消息：直接展示图片，不套用文字气泡（无 border/background/白框/padding）。
                    const stickerImg = message.stickerUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={publicImageVariantUrl(message.stickerUrl, 'thumb-md') || message.stickerUrl}
                        data-direct-bubble
                        draggable={false}
                        tabIndex={canQuote ? 0 : undefined}
                        alt={message.content || '表情'}
                        className="max-w-[120px] max-h-[120px] rounded-lg object-contain sm:max-w-[150px] sm:max-h-[150px]"
                      />
                    ) : null
                    return (
                      <div
                        key={message.id}
                        className={`friend-chat-message ${mine ? 'is-mine' : 'is-peer'}${highlightedQuoteAnchor === message.id ? ' is-quote-highlighted' : ''}`}
                        data-direct-message-id={message.id}
                        {...(canQuote ? quoteMenu.bind(message.id) : {})}
                      >
                        {quoteWindow?.beginning === message.id ? <span className="friend-chat-quote-window-note">引用附近的消息</span> : null}
                        {message.quote && !message.recalled ? (message.quote.available ? (
                          <button type="button" className="friend-chat-quote" aria-label="查看引用原消息"
                            onClick={() => { if (message.quote?.available) void jumpToQuote(message.quote.targetMessageId) }}>
                            <strong>{quoteSender(message.quote.senderId)}</strong><span>{message.quote.summary}</span>
                          </button>
                        ) : <span className="friend-chat-quote is-unavailable">原消息已不可用</span>) : null}
                        {message.recalled ? (
                          <span className="friend-chat-recalled" role="status">{mine ? '你撤回了一条消息' : '对方撤回了一条消息'}</span>
                        ) : postShareCard ? (
                          postShareCard.available ? (
                            <Link href={postShareCard.url} data-direct-bubble className="friend-chat-post-share-card" aria-label={`查看帖子：${postShareCard.title}`}>
                              {postShareCard.imageUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={postShareCard.imageUrl}
                                  alt=""
                                  className="friend-chat-post-share-image"
                                  onError={(event) => { event.currentTarget.remove() }}
                                />
                              ) : null}
                              <span className="friend-chat-post-share-label">帖子</span>
                              <strong>{postShareCard.title}</strong>
                              {postShareCard.authorName ? <span>{postShareCard.authorName}{postShareCard.boardName ? ` · ${postShareCard.boardName}` : ''}</span> : null}
                              {postShareCard.summary ? <small>{postShareCard.summary}</small> : null}
                              <em>查看帖子 →</em>
                            </Link>
                          ) : (
                            <div className="friend-chat-post-share-card is-unavailable" role="status">
                              <span className="friend-chat-post-share-label">帖子</span>
                              <strong>{postShareCard.title}</strong>
                            </div>
                          )
                        ) : materialShareCard ? (
                          materialShareCard.available ? (
                            <Link href={materialShareCard.url} data-direct-bubble className="friend-chat-post-share-card friend-chat-material-share-card" aria-label={`查看物料：${materialShareCard.title}`}>
                              {materialShareCard.imageUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={materialShareCard.imageUrl}
                                  alt=""
                                  className="friend-chat-post-share-image"
                                  onError={(event) => { event.currentTarget.remove() }}
                                />
                              ) : null}
                              <span className="friend-chat-post-share-label">物料</span>
                              <strong>{materialShareCard.title}</strong>
                              {materialShareCard.authorName ? <span>{materialShareCard.authorName}</span> : null}
                              {materialShareCard.summary ? <small>{materialShareCard.summary}</small> : null}
                              {materialShareCard.statusLabel ? <small>{materialShareCard.statusLabel}</small> : null}
                              <em>查看物料 →</em>
                            </Link>
                          ) : (
                            <div className="friend-chat-post-share-card friend-chat-material-share-card is-unavailable" role="status">
                              <span className="friend-chat-post-share-label">物料</span>
                              <strong>{materialShareCard.title}</strong>
                            </div>
                          )
                        ) : message.stickerUrl ? (
                          // 仅发送失败（FAILED）时才用无样式按钮包裹，点击重试；成功消息直接展示图片。
                          message.status === 'FAILED' ? (
                            <button
                              type="button"
                              className="friend-chat-sticker-message"
                              onClick={() => {
                                if (message.clientMessageId) {
                                  void sendMessage({
                                    content: message.content,
                                    clientMessageId: message.clientMessageId,
                                    source: 'sticker',
                                    optimisticId: message.id,
                                    quoteDraft: message.pendingQuoteId ? { targetMessageId: message.pendingQuoteId, preview: message.quote ?? unavailableDirectQuote } : null,
                                    stickerId: message.stickerId ?? undefined,
                                    stickerUrl: message.stickerUrl ?? null,
                                  }).then((success) => {
                                    if (success) setPendingSticker((current) => current?.id === message.stickerId ? null : current)
                                  })
                                }
                              }}
                              title="点击重试"
                            >
                              {stickerImg}
                            </button>
                          ) : (
                            stickerImg
                          )
                        ) : message.status === 'FAILED' ? (
                          <button
                            type="button"
                            className="friend-chat-bubble"
                            onClick={() => {
                              if (message.status === 'FAILED' && message.clientMessageId) {
                                void sendMessage({
                                  content: message.content,
                                  clientMessageId: message.clientMessageId,
                                  source: 'text',
                                  optimisticId: message.id,
                                  quoteDraft: message.pendingQuoteId ? { targetMessageId: message.pendingQuoteId, preview: message.quote ?? unavailableDirectQuote } : null,
                                }).then((success) => {
                                  if (success) setContent(current => current.trim() === message.content ? '' : current)
                                })
                              }
                            }}
                            title="点击重试"
                          >
                            {message.content}
                          </button>
                        ) : (
                          <div className="friend-chat-bubble" data-direct-bubble tabIndex={canQuote ? 0 : undefined}>{message.content || (message.type === 'IMAGE' ? '[图片]' : '')}</div>
                        )}
                        <div className="friend-chat-message-meta">
                          <time>{formatMessageTime(message.createdAt)}</time>
                          {canQuote ? (
                            <button type="button" className="friend-chat-quote-shortcut" aria-label="引用这条消息"
                              onClick={() => beginQuote(message)}>引用</button>
                          ) : null}
                          {canRecall ? (
                            <button
                              type="button"
                              className="friend-chat-recall"
                              onClick={() => void recallMessage(message)}
                              disabled={recallingMessageId === message.id}
                            >
                              {recallingMessageId === message.id ? '撤回中…' : '撤回'}
                            </button>
                          ) : null}
                          {mine && !message.recalled ? <MessageTicks status={message.status || (message.readAt ? 'READ' : 'SENT')} /> : null}
                        </div>
                        {quoteWindow?.ending === message.id ? <span className="friend-chat-quote-window-note">与下方记录之间可能还有消息</span> : null}
                        {canQuote && quoteMenu.active?.messageId === message.id ? (
                          <DirectMessageQuoteMenu menu={quoteMenu} onQuote={() => beginQuote(message)}
                            copyLabel={copyLabel}
                            onCopy={copyValue ? () => {
                              quoteMenu.restoreFocus()
                              try {
                                const value = copyLabel === '复制链接' ? new URL(copyValue, window.location.origin).href : copyValue
                                void copyText(value).catch(() => setError('复制失败，请重试'))
                              } catch { setError('复制失败，请重试') }
                            } : undefined}
                            onRecall={canRecall ? () => { dismissQuoteMenu(); void recallMessage(message) } : undefined}
                          />
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ))}
              {!messages.length ? <p className="friend-chat-empty">还没有消息，打个招呼吧。</p> : null}
            </div>
            {newMessageNotice ? <button type="button" className="friend-chat-new-message" onClick={() => scrollToBottom('smooth')}>有新消息 ↓</button> : null}
            {chatRelation?.canSendFirstMessage ? (
              <div className="friend-chat-relation-notice">你们还不是好友，关注对方并获得回关后即可开始正常聊天。你还可以发送一条主动消息。</div>
            ) : null}
            {chatRelation && !chatRelation.canSendFirstMessage && !chatRelation.canSendNormalMessage ? (
              <div className="friend-chat-relation-notice">
                {chatRelation.isBlocked ? '关系限制，无法发送消息。' : '关注对方并等待回关，即可开始聊天。'}
              </div>
            ) : null}
            {quoteDraft ? (
              <div className="friend-chat-quote-draft" aria-label="回复引用">
                <div>
                  {quoteDraft.preview.available ? <><strong>{quoteSender(quoteDraft.preview.senderId)}</strong><span>{quoteDraft.preview.summary}</span></>
                    : <span>原消息已不可用</span>}
                </div>
                <button type="button" onClick={() => setQuoteDraft(null)} aria-label="取消引用">×</button>
              </div>
            ) : null}
            <form className="friend-chat-composer" onSubmit={submitMessage}>
              <button
                type="button"
                className="friend-chat-sticker-btn"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setPickerOpen((value) => !value)}
                disabled={sending || Boolean(chatRelation && (chatRelation.isBlocked || (chatRelation.firstMessageUsed && !chatRelation.canSendNormalMessage)))}
                aria-label="选择表情包"
                aria-expanded={pickerOpen}
                title="表情包"
              >
                😊
              </button>
              {pendingSticker ? (
                <span className="friend-chat-sticker-preview">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={publicImageVariantUrl(pendingSticker.url, 'thumb-sm') || pendingSticker.url} alt={pendingSticker.name || '表情'} />
                  <button
                    type="button"
                    className="friend-chat-sticker-remove"
                    onClick={() => setPendingSticker(null)}
                    aria-label="移除表情"
                  >
                    ×
                  </button>
                </span>
              ) : null}
              <textarea
                ref={messageInputRef}
                value={content}
                maxLength={1000}
                rows={1}
                onChange={(event) => setContent(event.target.value)}
                onPointerDown={() => {
                  // Distinguish a real tap on the composer from a late
                  // programmatic focus caused by picker/message updates.
                  composerFocusIntentRef.current = true
                }}
                onFocus={() => {
                  // Only an explicit tap should restore the keyboard after a
                  // sticker send. System emoji insertion clears the same guard
                  // before its intentional focus call.
                  if (stickerSendFocusGuardRef.current && !composerFocusIntentRef.current) {
                    messageInputRef.current?.blur()
                    return
                  }
                  composerFocusIntentRef.current = false
                  stickerSendFocusGuardRef.current = false
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
                placeholder="输入私信…"
                aria-label="私信内容"
                disabled={Boolean(chatRelation && (chatRelation.isBlocked || (chatRelation.firstMessageUsed && !chatRelation.canSendNormalMessage)))}
              />
              <button type="submit" disabled={(!content.trim() && !pendingSticker) || sending || Boolean(chatRelation && (chatRelation.isBlocked || (chatRelation.firstMessageUsed && !chatRelation.canSendNormalMessage)))}>{sending ? '发送中…' : '发送'}</button>
            </form>
            <div className="relative">
              <StickerPicker
                open={pickerOpen}
                onClose={() => setPickerOpen(false)}
                onSelectSticker={sendSticker}
                onSelectEmoji={insertEmoji}
                composerRef={messageInputRef}
                mobileColumns={5}
                desktopColumns={5}
                mobileCellPx={64}
                desktopCellPx={64}
              />
            </div>
            </div>
          ) : (
            <>
              <FriendSwipePager
                active={primaryIndex}
                warmReady={neighborsWarm}
                onSelect={(index) => { const tab = PRIMARY_DOCK_TABS[index]; if (tab) selectPrimaryTab(tab) }}
                disabled={Boolean(profileFriend || friendGroupDialog || deleteFriendGroupTarget || deleteChatTarget || activeConversationMenuId)}
                panes={[
                  { id: 'chat', describedBy: directUnreadCount ? 'friend-dock-chat-unread-description' : undefined, label: <span className="friend-dock-chat-tab-label">好友{directUnreadCount ? <><span className="friend-dock-chat-tab-dot" data-friend-unread-dot aria-hidden="true" /><span id="friend-dock-chat-unread-description" hidden>有未读私信</span></> : null}</span>,
                    ready: conversationsLoaded || Boolean(chatListError), content: () => (
                <div className="friend-list-layout friend-chat-list-layout">
                  <div
                    ref={chatListRef}
                    data-swipe-scroll
                    className="friend-dock-list friend-chat-list"
                    role="region"
                    aria-label="好友会话列表"
                    tabIndex={0}
                    onScroll={(event) => {
                      chatListScrollTopRef.current = event.currentTarget.scrollTop
                      if (activeConversationMenuId) setActiveConversationMenuId(null)
                    }}
                  >
                    {loadingConversations && !conversationsLoaded ? <p className="friend-dock-empty">加载中…</p> : null}
                    {!loadingConversations && chatListError ? (
                      <div className="friend-chat-list-error" role="alert">
                        <p>{chatListError}</p>
                        <button type="button" onClick={() => void loadConversations()}>重试</button>
                      </div>
                    ) : null}
                    {!loadingConversations && !chatListError && conversationsLoaded && !conversations.length ? (
                      <div className="friend-chat-list-empty">
                        <p>暂无聊天</p>
                        <small>有新的私信后会显示在这里</small>
                      </div>
                    ) : null}
                    {conversationsLoaded ? conversations.map((conversation) => (
                      <ConversationRow
                        key={conversation.id}
                        conversation={conversation}
                        onOpen={() => void openChat(conversation.otherUser, conversation.id)}
                        onMarkRead={markConversationReadEnabled && conversation.latestMessage && conversation.unreadCount > 0
                          ? () => {
                              const anchor = conversation.latestMessage?.id
                              if (anchor) void markConversationRead(conversation.id, anchor, true)
                            }
                          : undefined}
                        markingRead={readingConversationId === conversation.id}
                        onDelete={() => {
                          setActiveConversationMenuId(null)
                          setDeleteChatTarget(conversation)
                        }}
                        onTogglePin={() => {
                          setActiveConversationMenuId(null)
                          void toggleConversationPin(conversation)
                        }}
                        pinning={pinningConversationId === conversation.id}
                        actionsOpen={activeConversationMenuId === conversation.id}
                        onToggleActions={() => setActiveConversationMenuId((current) => current === conversation.id ? null : conversation.id)}
                        onCloseActions={() => setActiveConversationMenuId(null)}
                      />
                    )) : null}
                    {nextConversationOffset !== null ? <div className="flex flex-col items-center gap-2 py-3">
                      {conversationPagingError ? <p role="alert" className="text-xs">{conversationPagingError}</p> : null}
                      <button type="button" className="rounded-lg border px-3 py-1 text-sm" disabled={loadingMoreConversations}
                        onClick={() => void loadConversations(true, false, nextConversationOffset)}>
                        {loadingMoreConversations ? '正在加载更多…' : '加载更多会话'}
                      </button>
                    </div> : null}
                    <div className="friend-dock-list-end" aria-hidden="true" />
                  </div>
                </div>
                  ) },
                  { id: 'contacts', label: '通讯录', ready: (friendListReady && (friendListViewMode === 'alphabetical' || [UNGROUPED_FRIEND_GROUP_ID, ...friendGroups.map(group => group.id)].every(id => collapsedGroupIds.has(id) || groupFriends[id] !== undefined))) || Boolean(error && !loadingList), content: () => (
            <div className="friend-list-layout">
            <div className="friend-dock-search">
              <input value={query} onChange={(event) => handleFriendSearchChange(event.target.value)} placeholder="搜索好友或其他用户" aria-label="搜索好友或其他用户" />
              {query ? <button type="button" onClick={() => handleFriendSearchChange('')} aria-label="清空搜索">×</button> : null}
            </div>
            {!isSearchMode ? (
              <div className="friend-dock-group-toolbar">
                <div className="friend-dock-view-switch" role="group" aria-label="好友列表查看方式">
                  <button
                    type="button"
                    className={friendListViewMode === 'alphabetical' ? 'is-active' : undefined}
                    aria-pressed={friendListViewMode === 'alphabetical'}
                    onClick={() => changeFriendListViewMode('alphabetical')}
                  >A-Z</button>
                  <button
                    type="button"
                    className={friendListViewMode === 'groups' ? 'is-active' : undefined}
                    aria-pressed={friendListViewMode === 'groups'}
                    onClick={() => changeFriendListViewMode('groups')}
                  >分组</button>
                </div>
                <button type="button" onClick={() => openFriendGroupDialog('create')}>新建分组</button>
              </div>
            ) : null}
            <div className="friend-dock-list-region">
            <div
              ref={friendListRef}
              data-swipe-scroll
              className={`friend-dock-list${showAlphabetIndex ? ' has-alphabet-index' : ''}`}
              role="region"
              aria-label={isSearchMode ? '好友搜索结果' : friendListViewMode === 'groups' ? '好友分组列表' : '通讯录好友列表'}
              tabIndex={0}
            >
              {isSearchMode ? visibleUsers.map((friend) => (
                <FriendRow
                  key={friend.id}
                  friend={friend}
                  groups={friendGroups}
                  searching
                  onProfile={() => setProfileFriend(friend)}
                  onChat={() => void openChat(friend)}
                  onMove={(groupId) => void moveFriendToGroup(friend, groupId)}
                  onDecide={(action) => void decideRequest(friend, action)}
                  onRelationshipChange={(status) => updateFriendRelationship(friend.id, status)}
                  onFollow={() => void followFriendToRoom(friend)}
                />
              )) : friendListViewMode === 'alphabetical' ? (
                friendListReady ? alphabeticalFriendSections.map((section) => (
                <section key={section.letter} className="friend-dock-alpha-section" data-friend-section={section.letter}>
                  <h3 className="friend-dock-alpha-header">{section.letter}</h3>
                  {section.friends.map((friend) => (
                    <FriendRow
                      key={friend.id}
                      friend={friend}
                      groups={friendGroups}
                      searching={false}
                      onProfile={() => setProfileFriend(friend)}
                      onChat={() => void openChat(friend)}
                      onMove={(groupId) => void moveFriendToGroup(friend, groupId)}
                      onDecide={(action) => void decideRequest(friend, action)}
                      onRelationshipChange={(status) => updateFriendRelationship(friend.id, status)}
                      onFollow={() => void followFriendToRoom(friend)}
                    />
                  ))}
                </section>
                )) : null
              ) : groupedFriendSections.map((group) => {
                const collapsed = collapsedGroupIds.has(group.id)
                return (
                  <section key={group.id} className="friend-dock-group">
                    <div className="friend-dock-group-header">
                      <button type="button" className="friend-dock-group-toggle" onClick={() => toggleFriendGroup(group.id)} aria-expanded={!collapsed}>
                        <span>{group.name} ({group.count})</span>
                        <span aria-hidden="true">{collapsed ? '▶' : '▼'}</span>
                      </button>
                      {group.id !== '__ungrouped__' ? (
                        <div className="friend-dock-group-actions">
                          <button type="button" onClick={() => openFriendGroupDialog('rename', group)} aria-label={`重命名${group.name}`}>重命名</button>
                          <button type="button" onClick={() => setDeleteFriendGroupTarget(group)} aria-label={`删除${group.name}`}>删除</button>
                        </div>
                      ) : null}
                    </div>
                    {!collapsed ? group.friends.map((friend) => (
                      <FriendRow
                        key={friend.id}
                        friend={friend}
                        groups={friendGroups}
                        searching={false}
                        onProfile={() => setProfileFriend(friend)}
                        onChat={() => void openChat(friend)}
                        onMove={(groupId) => void moveFriendToGroup(friend, groupId)}
                        onDecide={(action) => void decideRequest(friend, action)}
                        onRelationshipChange={(status) => updateFriendRelationship(friend.id, status)}
                        onFollow={() => void followFriendToRoom(friend)}
                      />
                    )) : null}
                    {!collapsed && groupFriends[group.id] === undefined && loadingGroupIds.has(group.id) ? <p className="friend-dock-empty">加载分组成员中…</p> : null}
                    {!collapsed && groupFriends[group.id] === undefined && !loadingGroupIds.has(group.id) && group.count > 0 ? (
                      <button type="button" className="friend-dock-load-more" onClick={() => void loadGroupFriends(group.id)}>
                        加载分组成员
                      </button>
                    ) : null}
                    {!collapsed && groupPagination[group.id]?.hasMore ? (
                      <button
                        type="button"
                        className="friend-dock-load-more"
                        onClick={() => void loadGroupFriends(group.id, groupPagination[group.id].page + 1, true)}
                        disabled={loadingGroupIds.has(group.id)}
                      >
                        {loadingGroupIds.has(group.id) ? '加载中…' : `加载更多${group.name}好友`}
                      </button>
                    ) : null}
                  </section>
                )
              })}
              {loadingList && !visibleUsers.length && (isSearchMode || !friendListReady) ? <p className="friend-dock-empty">加载中…</p> : null}
              {!loadingList && error && (isSearchMode || !friendListReady) && !visibleUsers.length ? (
                <div className="friend-dock-state is-error" role="alert">
                  <strong>好友列表加载失败</strong>
                  <p>{error}</p>
                  <button
                    type="button"
                    onClick={() => {
                      recordFriendDockDiag('retry')
                      setError('')
                      if (isSearchMode) setSearchRetry((attempt) => attempt + 1)
                      else void loadFriends(1, false, undefined, false, friendListViewMode === 'alphabetical')
                    }}
                  >重试</button>
                </div>
              ) : null}
              {!loadingList && !error && !visibleUsers.length ? <p className="friend-dock-empty">{isSearchMode ? (query.trim().length < 2 ? '请输入至少 2 个字符' : '没有找到匹配用户') : '暂无好友'}</p> : null}
              <div className="friend-dock-list-end" aria-hidden="true" />
            </div>
            {showAlphabetIndex ? (
              <FriendAlphabetIndex activeLetter={activeAlphabetLetter} onSelect={scrollToAlphabetLetter} />
            ) : null}
            </div>
            </div>
                  ) },
                  { id: 'today', label: '今天只做一件事', ready: Boolean(growthController.overview || growthController.error), content: () => <GrowthDockPane view="today" cache={growthCache.current} controller={growthController} feeEntry={open && growthView==='today' ? feeEntry : null} clearFeeEntry={clearFeeEntry} /> },
                  { id: 'new-life', label: '新生活', ready: Boolean(growthController.overview || growthController.error), content: () => <GrowthDockPane view="new-life" cache={growthCache.current} controller={growthController} /> },
                ]}
              />
            </>
          )}
        </div>
        </FriendDockBodyBoundary>
        {error ? <p className="friend-dock-error">{error}<button type="button" onClick={() => setError('')}>×</button></p> : null}
        {profileFriend ? <FriendProfileCard
          key={profileFriend.id}
          fromActivityDock
          viewerId={currentUserId}
          friend={profileFriend}
          onClose={() => setProfileFriend(null)}
          onNavigate={closeDock}
          onMessage={() => void openChat(profileFriend)}
          onRelationshipChange={(status, relation) => updateFriendRelationship(profileFriend.id, status, relation)}
        /> : null}
        <ConfirmDialog
          open={Boolean(deleteFriendGroupTarget)}
          title="删除分组？"
          description="删除分组不会删除好友，好友将移回未分组。"
          confirmLabel="确认删除"
          loading={Boolean(deletingFriendGroupId)}
          onConfirm={() => {
            if (deleteFriendGroupTarget) void deleteFriendGroup(deleteFriendGroupTarget)
          }}
          onCancel={() => {
            if (!deletingFriendGroupId) setDeleteFriendGroupTarget(null)
          }}
        />
        <ConfirmDialog
          open={Boolean(deleteChatTarget)}
          title="删除聊天？"
          description={deleteChatTarget
            ? `确认删除与「${getFriendDisplayName({ nickname: deleteChatTarget.otherUser.nickname, friendRemark: deleteChatTarget.otherUser.friendRemark, isFriendContext: true })}」的聊天吗？\n删除后，你这边的聊天记录将一并删除，无法恢复。`
            : undefined}
          confirmLabel="确认删除"
          loading={Boolean(deletingChatId)}
          onConfirm={() => {
            if (deleteChatTarget) void deleteConversation(deleteChatTarget)
          }}
          onCancel={() => {
            if (!deletingChatId) setDeleteChatTarget(null)
          }}
        />
      </section>
      <FriendGroupDialog
        open={Boolean(friendGroupDialog)}
        mode={friendGroupDialog?.mode || 'create'}
        name={friendGroupDialogName}
        error={friendGroupDialogError}
        busy={friendGroupDialogBusy}
        onNameChange={(event) => {
          setFriendGroupDialogName(event.target.value)
          if (friendGroupDialogError) setFriendGroupDialogError('')
        }}
        onSubmit={(event) => void submitFriendGroupDialog(event)}
        onCancel={closeFriendGroupDialog}
        onCompositionStart={handleFriendGroupDialogCompositionStart}
        onCompositionEnd={handleFriendGroupDialogCompositionEnd}
        onKeyDown={handleFriendGroupDialogKeyDown}
      />
    </div>,
    document.body,
  ) : null

  if (/^\/posts\/(?:new|[^/]+\/edit)\/?$/.test(pathname ?? '')) return null

  return (
    <div className={`friend-dock ${collapsed ? 'is-collapsed' : ''}`} data-friend-dock-open={open || undefined}><DecorationSlot name="friend-dock" />
      {overlay}
      {!open && collapsed ? (
        <button ref={toggleRef} type="button" className="friend-dock-toggle is-handle" onClick={() => setCollapsed(false)} aria-label="展开活跃症入口">
          ‹{friendDockUnreadCount !== null && friendDockUnreadCount > 0 ? <span className="friend-dock-unread-dot" /> : null}
        </button>
      ) : !open || !isMobileDrawer ? (
        <div className="friend-dock-actions">
          <button ref={toggleRef} type="button" className="friend-dock-toggle" onClick={open ? closeDock : () => openFriendList()} aria-label={open ? '关闭活跃症窗口' : '打开活跃症窗口'} aria-expanded={open}>
            活跃症{friendDockUnreadCount !== null && friendDockUnreadCount > 0 ? <b>{friendDockUnreadCount > 99 ? '99+' : friendDockUnreadCount}</b> : null}
          </button>
          <button type="button" className="friend-dock-collapse" onClick={() => { closeDock(); setCollapsed(true) }} aria-label="收起活跃症入口">›</button>
        </div>
      ) : null}
    </div>
  )
}

function ConversationRow({
  conversation,
  onOpen,
  onDelete,
  onTogglePin,
  onMarkRead,
  markingRead,
  pinning,
  actionsOpen,
  onToggleActions,
  onCloseActions,
}: {
  conversation: ConversationSummary
  onOpen: () => void
  onDelete: () => void
  onTogglePin: () => void
  onMarkRead?: () => void
  markingRead: boolean
  pinning: boolean
  actionsOpen: boolean
  onToggleActions: () => void
  onCloseActions: () => void
}) {
  const longPressTimerRef = useRef<number | null>(null)
  const longPressTriggeredRef = useRef(false)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const peer = conversation.otherUser
  const name = getFriendDisplayName({ nickname: peer.nickname, friendRemark: peer.friendRemark, isFriendContext: true })
  const preview = conversation.latestMessage?.preview
    || (conversation.latestMessage?.type === 'STICKER' ? '[表情]' : conversation.latestMessage?.content || '[消息]')

  useEffect(() => () => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
    pointerStartRef.current = null
  }, [])

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    pointerStartRef.current = null
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    cancelLongPress()
    if (event.pointerType !== 'touch') return
    pointerStartRef.current = { x: event.clientX, y: event.clientY }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null
      pointerStartRef.current = null
      longPressTriggeredRef.current = true
      onDelete()
    }, 600)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = pointerStartRef.current
    if (!start) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancelLongPress()
  }

  const handleClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false
      return
    }
    onOpen()
  }

  return (
    <article data-conversation-id={conversation.id} data-pinned={conversation.pinnedAt ? 'true' : 'false'} className={`friend-chat-row ${conversation.unreadCount ? 'has-unread' : ''}`}>
      <button
        type="button"
        className="friend-chat-row-main"
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onContextMenu={(event) => {
          event.preventDefault()
          onDelete()
        }}
        aria-label={`打开与${name}的聊天`}
      >
        <span className="friend-chat-row-avatar avatar-frame-fit-slot"><SafeAvatar src={profileImageUrl(peer.profile?.avatarUrl || peer.avatarUrl)} name={name} uid={peer.uid} className="h-full w-full" frameOutset={4} /></span>
        <span className="friend-chat-row-copy">
          <span className="friend-chat-row-heading">
            <strong><UserDisplayName name={name} uid={peer.uid} badges={peer.equippedBadges} badge={peer.equippedBadge} badgePresentation="summary" compact /></strong>
          </span>
          <span className="friend-chat-row-preview">
            <span>{preview}</span>
            {conversation.unreadCount > 0 ? <b>{conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}</b> : null}
          </span>
        </span>
      </button>
      <div className="friend-chat-row-meta">
        {conversation.lastMessageAt ? <time>{formatConversationTime(conversation.lastMessageAt)}</time> : null}
        <div className="friend-chat-row-actions" data-conversation-menu>
        <button
          type="button"
          onClick={onToggleActions}
          aria-label={`更多${name}的聊天操作`}
          aria-haspopup="menu"
          aria-expanded={actionsOpen}
          title="更多操作"
        >⋯</button>
        {actionsOpen ? (
          <div className="friend-chat-row-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseActions()
                onTogglePin()
              }}
              disabled={pinning}
            >
              {pinning ? '处理中…' : conversation.pinnedAt ? '取消置顶' : '置顶聊天'}
            </button>
            {onMarkRead ? (
              <button type="button" role="menuitem" disabled={markingRead} onClick={() => {
                onCloseActions()
                onMarkRead()
              }}>标为已读</button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseActions()
                onDelete()
              }}
              title="删除聊天"
            >删除聊天</button>
          </div>
        ) : null}
        </div>
      </div>
    </article>
  )
}

function FriendRow({
  friend,
  groups,
  searching,
  onProfile,
  onChat,
  onMove,
  onDecide,
  onRelationshipChange,
  onFollow,
}: {
  friend: FriendDockUser
  groups: FriendGroup[]
  searching: boolean
  onProfile: () => void
  onChat: () => void
  onMove: (groupId: string | null) => void
  onDecide: (action: 'accept' | 'reject') => void
  onRelationshipChange: (status: RelationshipStatus) => void
  onFollow: () => void
}) {
  const [actionsOpen, setActionsOpen] = useState(false)
  const status = friend.relationshipStatus || 'FRIEND'
  const name = getFriendDisplayName({ nickname: friend.nickname, friendRemark: friend.friendRemark, isFriendContext: status === 'FRIEND' })
  const avatar = profileImageUrl(friend.profile?.avatarUrl || friend.avatarUrl)
  const presence = friend.undercoverPresence
  return (
    <article data-friend-id={friend.id} className={`friend-dock-row ${friend.unreadCount ? 'has-unread' : ''}`}>
      <button type="button" className="friend-dock-avatar-button" onClick={onProfile} aria-label={`查看${name}的资料卡`}>
        <SafeAvatar src={avatar} name={name} uid={friend.uid} className="h-full w-full" frameOutset={4} />
      </button>
      <div className="friend-dock-row-main">
        <button type="button" className="friend-dock-row-name" onClick={status === 'FRIEND' ? onChat : onProfile}>
          <strong><UserDisplayName name={name} uid={friend.uid} badges={friend.equippedBadges} badge={friend.equippedBadge} compact maxDisplay={1} /></strong>
          <small>UID {formatUid(friend.uid)} · {friend.levelName || '初入E院'}</small>
        </button>
        {!searching ? (
          presence ? (
            <UndercoverPresenceLine presence={presence} onFollow={onFollow} />
          ) : (
            <button type="button" className="friend-dock-conversation-preview" onClick={onChat}>
              <span>{!friend.lastMessage ? '暂无私信' : (friend.lastMessage.type === 'STICKER' ? '[表情]' : friend.lastMessage.content)}</span>
              {friend.lastMessageAt ? <time>{formatConversationTime(friend.lastMessageAt)}</time> : null}
            </button>
          )
        ) : <RelationshipActions uid={friend.uid} targetName={name} status={status} onChat={onChat} onDecide={onDecide} onStatusChange={onRelationshipChange} />}
      </div>
      {friend.unreadCount ? <b className="friend-dock-row-unread">{friend.unreadCount > 99 ? '99+' : friend.unreadCount}</b> : null}
      {status === 'FRIEND' ? (
        <div className="friend-dock-row-actions">
          <button type="button" onClick={() => setActionsOpen((value) => !value)} aria-label={`更多${name}的操作`} aria-expanded={actionsOpen}>⋯</button>
          {actionsOpen ? (
            <label className="friend-dock-move-menu">
              <span>移动到分组</span>
              <select
                value={friend.groupId || ''}
                onChange={(event) => {
                  onMove(event.target.value || null)
                  setActionsOpen(false)
                }}
                aria-label={`移动${name}到分组`}
              >
                <option value="">未分组</option>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

function UndercoverPresenceLine({ presence, onFollow }: { presence: UndercoverPresence; onFollow: () => void }) {
  const isWaiting = presence.status === 'WAITING'
  return (
    <div className="friend-dock-presence">
      <span className="friend-dock-presence-label">{isWaiting ? '卧底巨星 · 房间中' : '卧底巨星 · 游戏中'}</span>
      {isWaiting ? (
        presence.canJoin ? (
          <button type="button" className="friend-dock-presence-follow" onClick={onFollow}>跟随进入</button>
        ) : (
          <span className="friend-dock-presence-full">房间已满</span>
        )
      ) : null}
    </div>
  )
}

function RelationshipActions({
  uid,
  targetName,
  status,
  onChat,
  onDecide,
  onStatusChange,
}: {
  uid: number
  targetName: string
  status: RelationshipStatus
  onChat: () => void
  onDecide: (action: 'accept' | 'reject') => void
  onStatusChange: (status: RelationshipStatus) => void
}) {
  if (status === 'FRIEND') return <div className="friend-relationship-actions"><span>已是好友</span><button type="button" onClick={onChat}>发私信</button></div>
  if (status === 'OUTGOING_PENDING') return <div className="friend-relationship-actions"><span>还不是好友</span><button type="button" disabled>已发送申请</button></div>
  if (status === 'INCOMING_PENDING') return <div className="friend-relationship-actions"><span>对方申请添加你</span><button type="button" onClick={() => onDecide('accept')}>同意</button><button type="button" onClick={() => onDecide('reject')}>拒绝</button></div>
  if (status === 'SELF') return <div className="friend-relationship-actions"><span>这是你自己</span></div>
  if (status === 'BLOCKED') return <div className="friend-relationship-actions"><span>无法添加</span></div>
  return <div className="friend-relationship-actions"><span>还不是好友</span><AddFriendButton uid={uid} targetName={targetName} initialStatus="NONE" onStatusChange={(next) => onStatusChange(next === 'PENDING' ? 'OUTGOING_PENDING' : next === 'RECEIVED' ? 'INCOMING_PENDING' : next)} /></div>
}

const FRIEND_LIST_VIEW_MODE_STORAGE_KEY = 'friendListViewMode'

function MessageTicks({ status }: { status: MessageStatus }) {
  if (status === 'SENDING') return <span title="发送中" aria-label="发送中">…</span>
  if (status === 'FAILED') return <span className="is-failed" title="发送失败，点击重试" aria-label="发送失败">!</span>
  if (status === 'READ') return <span className="is-read" title="对方已读" aria-label="对方已读">✓✓</span>
  return <span title="服务端已保存，对方未读" aria-label="已发送，对方未读">✓</span>
}

function compareDirectSequence(a: string, b: string) {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)
}

function directCursorAdvances(current: string, next: string) {
  if (current.startsWith('s:')) return next.startsWith('s:') && compareDirectSequence(next.slice(2), current.slice(2)) >= 0
  return next.startsWith('s:') || next >= current
}

function compareMessages(a: Message, b: Message) {
  const category = (message: Message) => message.id.startsWith('pending:') ? 2 : message.sequence ? 1 : 0
  const order = category(a) - category(b)
  if (order) return order
  if (a.sequence && b.sequence) return compareDirectSequence(a.sequence, b.sequence)
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id)
}

function groupMessages(messages: Message[]) {
  const groups = new Map<string, Message[]>()
  messages.forEach((message) => {
    const label = formatDateGroup(message.createdAt)
    groups.set(label, [...(groups.get(label) || []), message])
  })
  return [...groups.entries()].map(([label, rows]) => ({ label, messages: rows }))
}

function formatDateGroup(value: string) {
  const date = new Date(value)
  const now = new Date()
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
  const key = formatter.format(date)
  const today = formatter.format(now)
  const yesterday = formatter.format(new Date(now.getTime() - 86_400_000))
  if (key === today) return '今天'
  if (key === yesterday) return '昨天'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }),
    month: 'long',
    day: 'numeric',
  }).format(date)
}

function formatMessageTime(value: string) {
  const formatted = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    hourCycle: 'h23',
  }).format(new Date(value))

  return formatted.replace(/^24:/, '00:')
}

function formatConversationTime(value: string) {
  const date = new Date(value)
  const now = new Date()
  return date.toDateString() === now.toDateString()
    ? formatMessageTime(value)
    : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' }).format(date)
}
