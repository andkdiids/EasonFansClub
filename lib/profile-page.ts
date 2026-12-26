import { profileImageUrl } from '@/lib/images'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { getShanghaiDateKey } from '@/lib/checkin'
import { prisma } from '@/lib/prisma'
import { publicModerationText } from '@/lib/content-moderation'
import type { Prisma } from '@prisma/client'
import { profileCheckInMessageDayRange } from '@/lib/profile-checkin-message-window'

export type ProfileWallVisibility = 'PUBLIC' | 'FRIENDS' | 'CLOSED'

export const PROFILE_RECORD_PAGE_SIZE = 10
// 作品网格首批 18 条：足够铺满 390–1280 的首屏视口，后续由无限滚动追加。
export const PROFILE_POST_PAGE_SIZE = 18

export type ProfileRecordPagination = {
  page: number
  pageSize: number
  total: number
  totalPages: number
  hasMore: boolean
}

export type ProfileRecentMessage = {
  id: string
  date: string
  mood: string | null
  moodType: string | null
  moodEmoji: string | null
  moodText: string | null
  content: string
  moderationStatus: string
  createdAt: string
  editedAt: string | null
  canEdit: boolean
  ipRegion: string | null
  likeCount: number
  commentCount: number
  comments: Array<{
    id: string
    parentId: string | null
    content: string
    moderationStatus: string
    createdAt: string
    ipRegion: string | null
    authorName: string
    authorAvatarUrl: string | null
  }>
}

type ProfileRecentMessageRow = {
  id: string
  date: Date
  mood: string | null
  moodType: string | null
  moodEmoji: string | null
  moodText: string | null
  content: string
  moderationStatus: string
  createdAt: Date
  editedAt: Date | null
  ipRegion: string | null
  likeCount: number
  commentCount: number
  CheckIn: { userId: string; checkinDateKey: string; type: string; isMakeUp: boolean } | null
  DailyMessageComment: Array<{
    id: string
    parentId: string | null
    content: string
    moderationStatus: string
    createdAt: Date
    ipRegion: string | null
    User: {
      id: string
      nickname: string
      usernameModerationStatus: string
      nicknameModerationStatus: string
      avatarUrl: string | null
      Profile: { displayName: string | null; displayNameModerationStatus: string; avatarUrl: string | null } | null
    }
  }>
}

export function getProfileRecordPagination(total: number, requestedPage: number, pageSize = PROFILE_RECORD_PAGE_SIZE): ProfileRecordPagination {
  const safePageSize = Math.min(50, Math.max(1, Math.trunc(pageSize) || PROFILE_RECORD_PAGE_SIZE))
  const safeTotal = Math.max(0, Math.trunc(total) || 0)
  const totalPages = Math.max(1, Math.ceil(safeTotal / safePageSize))
  const page = Math.min(Math.max(1, Math.trunc(requestedPage) || 1), totalPages)
  return { page, pageSize: safePageSize, total: safeTotal, totalPages, hasMore: page < totalPages }
}

async function mapProfileRecentMessages(rows: ProfileRecentMessageRow[], userId: string, viewerId?: string | null, now = new Date()): Promise<ProfileRecentMessage[]> {
  const todayKey = getShanghaiDateKey(now)
  return rows.map((message) => ({
    id: message.id,
    date: message.date.toISOString(),
    mood: message.mood,
    moodType: message.moodType,
    moodEmoji: message.moodEmoji,
    moodText: message.moodText,
    content: publicModerationText(message.content, message.moderationStatus),
    moderationStatus: message.moderationStatus,
    createdAt: message.createdAt.toISOString(),
    editedAt: message.editedAt?.toISOString() || null,
    canEdit: viewerId === userId
      && getShanghaiDateKey(message.date) === todayKey
      && message.CheckIn?.userId === userId
      && message.CheckIn.checkinDateKey === todayKey
      && message.CheckIn.type === 'NORMAL'
      && !message.CheckIn.isMakeUp,
    ipRegion: message.ipRegion,
    likeCount: message.likeCount,
    commentCount: message.commentCount,
    comments: message.DailyMessageComment.map((comment) => ({
      id: comment.id,
      parentId: comment.parentId,
      content: publicModerationText(comment.content, comment.moderationStatus),
      moderationStatus: comment.moderationStatus,
      createdAt: comment.createdAt.toISOString(),
      ipRegion: comment.ipRegion,
      authorName: getPublicUserDisplayName(comment.User),
      authorAvatarUrl: profileImageUrl(comment.User.Profile?.avatarUrl || comment.User.avatarUrl),
    })),
  }))
}

export async function loadProfileRecentMessagesPage(
  userId: string,
  viewerId?: string | null,
  requestedPage = 1,
  pageSize = PROFILE_RECORD_PAGE_SIZE,
  now = new Date(),
): Promise<{ messages: ProfileRecentMessage[]; pagination: ProfileRecordPagination; visible: boolean }> {
  const hidden = { messages: [], pagination: getProfileRecordPagination(0, requestedPage, pageSize), visible: false }
  const isSelf = viewerId === userId
  try {
    // Use a single consistent database snapshot for eligibility, count and page.
    // No cached public result is shared across profiles, viewers or day boundaries.
    return await prisma.$transaction(async tx => {
      const owner = await tx.user.findFirst({ where: { id: userId, status:'ACTIVE', isDeleted:false, Profile:{ isNot:null } }, select:{id:true} })
      if (!owner) return hidden
      const where: Prisma.DailyMessageWhereInput = { userId, isDeleted:false }
      if (!isSelf) {
        const [privacy, preference, block] = await Promise.all([
          tx.userPrivacySetting.findUnique({ where:{userId}, select:{showCheckInMessages:true,profileCheckInMessageWindow:true} }),
          tx.profileRecordPreference.findUnique({ where:{userId_section:{userId,section:'recent-messages'}},select:{isVisible:true} }),
          viewerId ? tx.block.findFirst({ where:{OR:[{blockerId:viewerId,blockedId:userId},{blockerId:userId,blockedId:viewerId}]},select:{id:true} }) : Promise.resolve(null),
        ])
        if (privacy?.showCheckInMessages === false || preference?.isVisible === false || block || privacy?.profileCheckInMessageWindow === 'ONLY_ME') return hidden
        where.moderationStatus = 'APPROVED'
        const range = profileCheckInMessageDayRange(now)
        where.date = privacy?.profileCheckInMessageWindow === 'THREE_DAYS' ? range : { lt:range.lt }
      }
      const total = await tx.dailyMessage.count({ where })
      const pagination = getProfileRecordPagination(total, requestedPage, pageSize)
      const rows = await tx.dailyMessage.findMany({
      where,
      orderBy: [{ createdAt:'desc' },{ id:'desc' }],
      skip: (pagination.page - 1) * pagination.pageSize,
      take: pagination.pageSize,
      select: {
        id: true,
        date: true,
        mood: true,
        moodType: true,
        moodEmoji: true,
        moodText: true,
        content: true,
        moderationStatus: true,
        createdAt: true,
        editedAt: true,
        ipRegion: true,
        likeCount: true,
        commentCount: true,
        CheckIn: { select: { userId: true, checkinDateKey: true, type: true, isMakeUp: true } },
        DailyMessageComment: {
          where: { isDeleted: false, ...(isSelf ? {} : { moderationStatus:'NORMAL' as const, User:{status:'ACTIVE' as const,isDeleted:false} }) },
          orderBy: [{ createdAt:'asc' },{ id:'asc' }],
          select: {
            id: true,
            parentId: true,
            content: true,
            moderationStatus: true,
            createdAt: true,
            ipRegion: true,
            User: {
              select: {
                id: true,
                nickname: true,
                usernameModerationStatus: true,
                nicknameModerationStatus: true,
                nicknameViolationDisplay: true,
                avatarUrl: true,
                Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
              },
            },
          },
        },
      },
    })

      return { messages: await mapProfileRecentMessages(rows,userId,viewerId,now), pagination, visible:true }
    }, { isolationLevel:'RepeatableRead' })
  } catch (error) {
    console.error('[profile-page.recentMessages.page]', error)
    return hidden
  }
}

export async function loadProfileRecentMessages(userId: string, viewerId?: string | null): Promise<ProfileRecentMessage[]> {
  try {
    const result = await loadProfileRecentMessagesPage(userId, viewerId)
    return result.messages
  } catch (error) {
    console.error('[profile-page.recentMessages]', error)
    return []
  }
}
