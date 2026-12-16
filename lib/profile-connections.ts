import { Prisma } from '@prisma/client'
import { PUBLIC_USER_FALLBACK_NAME, VIOLATION_USER_TEXT } from '@/lib/public-user-name'
import { prisma } from '@/lib/prisma'
import { getConnectionCounts } from '@/lib/relation'

/**
 * 个人主页的「关注 / 粉丝」计数。
 *
 * 复用现有的 `FriendFollow` 关系表：`followerId → followedId` 表示关注。
 * 两个计数都是公开的社交数据（不涉及隐私设置），与好友列表同源。
 */
export type ProfileConnectionCounts = { following: number; followers: number; mutual: number }

export async function getProfileConnectionCounts(userId: string): Promise<ProfileConnectionCounts> {
  // FRIEND_RELATION_V3: counts and lists must share the canonical relation layer
  // (FriendFollow + Block). Friendship is only a compatibility projection.
  return getConnectionCounts(userId)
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

export type ConnectionRelation = 'SELF' | 'NONE' | 'FOLLOWING' | 'FOLLOW_BACK' | 'MUTUAL'

export type ProfileConnectionRow = ProfileConnectionUser & { relation: ConnectionRelation }

/**
 * 关注/粉丝列表：附带「当前登录用户与每一行的真实关系」，
 * 供列表渲染 关注/已关注/回关/互相关注 状态（仅展示，不发请求）。
 */

type EdgeMatch = { id: string }
function relationSearchFilter(ownerId: string, kind: 'following' | 'followers', keyword: string) {
  const followed = kind === 'following'
  const join = followed ? Prisma.sql`f.followedId` : Prisma.sql`f.followerId`
  const owner = followed ? Prisma.sql`f.followerId` : Prisma.sql`f.followedId`
  const numeric = /^(?:uid\s*)?[0-9]{1,12}$/i.test(keyword) ? keyword.replace(/^uid\s*/i, '') : null
  const uidFilter = numeric ? Prisma.sql`
    OR u.uid = ${Number(numeric)}
    OR INSTR(CAST(u.uid AS CHAR), ${numeric}) > 0
    OR INSTR(LPAD(CAST(u.uid AS CHAR), 5, '0'), ${numeric}) > 0
  ` : Prisma.empty
  return Prisma.sql`
    FROM FriendFollow f
    INNER JOIN \`User\` u ON u.id = ${join}
    INNER JOIN Profile p ON p.userId = u.id
    WHERE ${owner} = ${ownerId} AND u.status = 'ACTIVE' AND u.isDeleted = FALSE AND u.uid > 0
      AND (INSTR(LOWER(CASE WHEN u.nicknameModerationStatus = 'VIOLATION'
        THEN COALESCE(NULLIF(TRIM(u.nicknameViolationDisplay), ''), ${VIOLATION_USER_TEXT})
        ELSE COALESCE(NULLIF(TRIM(u.nickname), ''), ${PUBLIC_USER_FALLBACK_NAME}) END), LOWER(${keyword})) > 0 ${uidFilter})
  `
}

export function normalizeConnectionSearch(value: string | null | undefined) {
  return (value ?? '').trim().slice(0, 64)
}

export async function loadProfileConnections(
  userId: string,
  kind: 'following' | 'followers',
  page: number,
  viewerId?: string | null,
  search?: string,
): Promise<{ users: ProfileConnectionRow[]; total: number; page: number; totalPages: number }> {
  const safePage = Math.max(1, Math.trunc(page) || 1)
  const where = kind === 'following'
    ? { followerId: userId, User_FriendFollow_followedIdToUser: activeUserWhere }
    : { followedId: userId, User_FriendFollow_followerIdToUser: activeUserWhere }
  const keyword = normalizeConnectionSearch(search)
  const select = {
    User_FriendFollow_followerIdToUser: { select: connectionUserSelect },
    User_FriendFollow_followedIdToUser: { select: connectionUserSelect },
  } as const
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const offset = (safePage - 1) * PROFILE_CONNECTION_PAGE_SIZE
  const filter = keyword ? relationSearchFilter(userId, kind, keyword) : null
  const matches = filter ? await Promise.all([
    prisma.$queryRaw<EdgeMatch[]>`SELECT f.id ${filter} ORDER BY f.createdAt DESC, f.id DESC LIMIT ${PROFILE_CONNECTION_PAGE_SIZE} OFFSET ${offset}`,
    prisma.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${filter}`,
  ]) : null
  const [rows, total] = matches ? [
    matches[0].length ? await prisma.friendFollow.findMany({ where: { ...where, id: { in: matches[0].map(row => row.id) } }, orderBy, select }) : [],
    Number(matches[1][0]?.total ?? 0),
  ] : await Promise.all([
    prisma.friendFollow.findMany({ where, orderBy, skip: offset, take: PROFILE_CONNECTION_PAGE_SIZE, select }),
    prisma.friendFollow.count({ where }),
  ])
  const users: ProfileConnectionRow[] = rows.map((row) => {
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
      relation: 'NONE',
    }
  })

  // 批量补齐 viewer 关系：viewer → 各行的关注、各行 → viewer 的关注。
  if (viewerId) {
    const rowIds = users.map((user) => user.id).filter((id) => id !== viewerId)
    const [viewerFollows, viewerFollowers] = rowIds.length ? await Promise.all([
      prisma.friendFollow.findMany({
        where: { followerId: viewerId, followedId: { in: rowIds } },
        select: { followedId: true },
      }),
      prisma.friendFollow.findMany({
        where: { followedId: viewerId, followerId: { in: rowIds } },
        select: { followerId: true },
      }),
    ]) : [[], []]
    const followedSet = new Set(viewerFollows.map((row) => row.followedId))
    const followerSet = new Set(viewerFollowers.map((row) => row.followerId))
    for (const user of users) {
      if (user.id === viewerId) { user.relation = 'SELF'; continue }
      const out = followedSet.has(user.id)
      const back = followerSet.has(user.id)
      user.relation = out && back ? 'MUTUAL' : out ? 'FOLLOWING' : back ? 'FOLLOW_BACK' : 'NONE'
    }
  }
  return {
    users,
    total,
    page: safePage,
    totalPages: Math.max(1, Math.ceil(total / PROFILE_CONNECTION_PAGE_SIZE)),
  }
}
