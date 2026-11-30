import { prisma } from '@/lib/prisma'

/**
 * 个人主页的「关注 / 粉丝」计数。
 *
 * 复用现有的 `FriendFollow` 关系表：`followerId → followedId` 表示关注。
 * 两个计数都是公开的社交数据（不涉及隐私设置），与好友列表同源。
 */
export type ProfileConnectionCounts = { following: number; followers: number }

export async function getProfileConnectionCounts(userId: string): Promise<ProfileConnectionCounts> {
  const [following, followers] = await Promise.all([
    prisma.friendFollow.count({ where: { followerId: userId } }),
    prisma.friendFollow.count({ where: { followedId: userId } }),
  ])
  return { following, followers }
}

export const PROFILE_CONNECTION_PAGE_SIZE = 30

export type ProfileConnectionUser = {
  id: string
  uid: number
  nickname: string
  avatarUrl: string | null
  displayName: string | null
  displayNameModerationStatus: string | null
  usernameModerationStatus: string | null
  nicknameModerationStatus: string | null
  nicknameViolationDisplay: string | null
}

const connectionUserSelect = {
  id: true,
  uid: true,
  nickname: true,
  avatarUrl: true,
  usernameModerationStatus: true,
  nicknameModerationStatus: true,
  nicknameViolationDisplay: true,
  Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
} as const

/** 只返回仍然可用（未注销、已激活、有资料）的账号，和好友列表一致。 */
const activeUserWhere = {
  uid: { gt: 0 },
  status: 'ACTIVE' as const,
  isDeleted: false,
  Profile: { isNot: null },
}

export async function loadProfileConnections(
  userId: string,
  kind: 'following' | 'followers',
  page: number,
): Promise<{ users: ProfileConnectionUser[]; total: number; page: number; totalPages: number }> {
  const safePage = Math.max(1, Math.trunc(page) || 1)
  const where = kind === 'following'
    ? { followerId: userId, User_FriendFollow_followedIdToUser: activeUserWhere }
    : { followedId: userId, User_FriendFollow_followerIdToUser: activeUserWhere }
  const [rows, total] = await Promise.all([
    prisma.friendFollow.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (safePage - 1) * PROFILE_CONNECTION_PAGE_SIZE,
      take: PROFILE_CONNECTION_PAGE_SIZE,
      select: {
        User_FriendFollow_followerIdToUser: { select: connectionUserSelect },
        User_FriendFollow_followedIdToUser: { select: connectionUserSelect },
      },
    }),
    prisma.friendFollow.count({ where }),
  ])
  const users = rows.map((row) => {
    const user = kind === 'following' ? row.User_FriendFollow_followedIdToUser : row.User_FriendFollow_followerIdToUser
    return {
      id: user.id,
      uid: user.uid,
      nickname: user.nickname,
      avatarUrl: user.Profile?.avatarUrl || user.avatarUrl,
      displayName: user.Profile?.displayName ?? null,
      displayNameModerationStatus: user.Profile?.displayNameModerationStatus ?? null,
      usernameModerationStatus: user.usernameModerationStatus,
      nicknameModerationStatus: user.nicknameModerationStatus,
      nicknameViolationDisplay: user.nicknameViolationDisplay,
    }
  })
  return {
    users,
    total,
    page: safePage,
    totalPages: Math.max(1, Math.ceil(total / PROFILE_CONNECTION_PAGE_SIZE)),
  }
}
