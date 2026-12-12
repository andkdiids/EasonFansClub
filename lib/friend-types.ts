export type RelationshipStatus =
  | 'FRIEND'
  | 'FOLLOWED'
  | 'OUTGOING_PENDING'
  | 'INCOMING_PENDING'
  | 'NONE'
  | 'SELF'
  | 'BLOCKED'

export type UndercoverPresence = {
  status: 'WAITING' | 'PLAYING'
  roomId: string
  roomCode: string
  canJoin: boolean
  requiresPassword: boolean
}

export type FriendDockUser = {
  id: string
  uid: number
  nickname: string
  /** 当前用户在好友/联系人语境下看到的名称；公开昵称仍保留在 nickname。 */
  displayName: string
  friendRemark?: string | null
  avatarUrl: string | null
  bio: string | null
  gender?: string | null
  customGender?: string | null
  ipRegion?: string | null
  /** Viewer-relative follow state, separate from legacy friend requests. */
  quickRelation?: import('@/lib/quick-relationship').QuickRelation
  isOnline: boolean
  lastActiveAt: string | null
  createdAt: string
  level: number
  levelName: string
  equippedBadges?: import('@/lib/badge-types').EquippedBadgeView[]
  equippedBadge?: import('@/lib/badge-types').EquippedBadgeView | null
  groupId?: string | null
  profile: {
    displayName: string | null
    avatarUrl: string | null
    bio: string | null
  } | null
  relationshipStatus?: RelationshipStatus
  requestId?: string | null
  conversationId?: string | null
  unreadCount?: number
  lastMessageAt?: string | null
  lastMessage?: {
    id: string
    content: string
    createdAt: string
    senderId: string
    type?: string | null
  } | null
  undercoverPresence?: UndercoverPresence | null
}
