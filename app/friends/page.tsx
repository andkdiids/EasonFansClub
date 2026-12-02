import type { ReactNode } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { FriendActivityPanel } from '@/components/FriendActivityPanel'
import { SafeAvatar } from '@/components/SafeAvatar'
import { UserDisplayName } from '@/components/UserDisplayName'
import { getCurrentUser } from '@/lib/auth'
import { getEquippedBadgesForUsers } from '@/lib/badge-service'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { activeUserWhere } from '@/lib/friends'
import { getMutualFriendIds } from '@/lib/relation'
import { profileImageUrl } from '@/lib/images'
import { getProfileConnectionCounts, loadProfileConnections, type ConnectionRelation } from '@/lib/profile-connections'
import { prisma } from '@/lib/prisma'
import { formatUid } from '@/lib/uid'

export const dynamic = 'force-dynamic'

type RelationTab = 'friends' | 'following' | 'followers'

const PAGE_SIZE = 30

export default async function FriendsPage({ searchParams }: { searchParams: Promise<{ relation?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const params = await searchParams
  const tab: RelationTab = params.relation === 'following' || params.relation === 'followers' ? params.relation : 'friends'

  // 好友 = 互相关注（派生 Friendship 表直接读取，含备注与徽章）。
  const mutualIds = await getMutualFriendIds(user.id)
  const friendships = tab === 'friends'
    ? await prisma.friendship.findMany({
      where: {
        AND: [
          { OR: [{ userAId: user.id, userBId: { in: mutualIds } }, { userBId: user.id, userAId: { in: mutualIds } }] },
          { User_Friendship_userAIdToUser: activeUserWhere },
          { User_Friendship_userBIdToUser: activeUserWhere },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: PAGE_SIZE,
      select: {
        createdAt: true,
        User_Friendship_userAIdToUser: { select: friendUserSelect },
        User_Friendship_userBIdToUser: { select: friendUserSelect },
      },
    })
    : []
  const friendRows = friendships.map((row) => row.User_Friendship_userAIdToUser.id === user.id
    ? row.User_Friendship_userBIdToUser
    : row.User_Friendship_userAIdToUser)
  const friendFriendshipAt = new Map(friendships.map((row) => {
    const other = row.User_Friendship_userAIdToUser.id === user.id
      ? row.User_Friendship_userBIdToUser
      : row.User_Friendship_userAIdToUser
    return [other.id, row.createdAt]
  }))

  const [counts, followList, friendCountRows] = await Promise.all([
    getProfileConnectionCounts(user.id),
    tab === 'friends' ? Promise.resolve(null) : loadProfileConnections(user.id, tab === 'following' ? 'following' : 'followers', 1, user.id),
    prisma.friendship.count({
      where: {
        AND: [
          { OR: [{ userAId: user.id, userBId: { in: mutualIds } }, { userBId: user.id, userAId: { in: mutualIds } }] },
          { User_Friendship_userAIdToUser: activeUserWhere },
          { User_Friendship_userBIdToUser: activeUserWhere },
        ],
      },
    }),
  ])

  const badgeUserIds = tab === 'friends' ? friendRows.map((row) => row.id) : (followList?.users || []).map((row) => row.id)
  const equippedBadges = await getEquippedBadgesForUsers(badgeUserIds)
  const remarks = await prisma.friendRemark.findMany({
    where: { ownerId: user.id, friendId: { in: badgeUserIds } },
    select: { friendId: true, remark: true },
  })
  const remarkMap = new Map(remarks.map((row) => [row.friendId, row.remark]))

  return (
    <main className="site-page-main flat-page mx-auto max-w-6xl space-y-6 px-5 py-8">
      <section className="rounded-sm border border-sky-100 bg-white/85 p-7 shadow-sm">
        <p className="text-sm font-black uppercase tracking-[0.22em] text-brand-700">Friends</p>
        <h1 className="mt-3 text-4xl font-black text-brand-950">关注与好友</h1>
        <p className="mt-3 text-sm font-bold text-slate-500">
          关注无需对方审核；互相关注后自动成为好友并解锁私聊。好友备注、分组与历史聊天全部保留。
        </p>
      </section>

      <nav aria-label="关系分类" className="flex flex-wrap gap-2 rounded-sm bg-sky-50 p-1.5">
        <TabLink current={tab} value="friends">好友 {friendCountRows}</TabLink>
        <TabLink current={tab} value="following">关注 {counts.following}</TabLink>
        <TabLink current={tab} value="followers">粉丝 {counts.followers}</TabLink>
      </nav>

      {tab === 'friends'
        ? (friendRows.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {friendRows.map((row) => (
              <FriendRow
                key={row.id}
                user={row}
                relation="MUTUAL"
                remark={remarkMap.get(row.id) || null}
                equippedBadges={equippedBadges.get(row.id) || []}
                equippedBadge={equippedBadges.get(row.id)?.[0] || null}
                since={friendFriendshipAt.get(row.id) || null}
              />
            ))}
          </ul>
        ) : <Empty text="互相关注后会出现在这里" />)
        : (followList?.users.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {followList.users.map((row) => (
              <FriendRow
                key={row.id}
                user={{ ...row, Profile: { displayName: row.displayName, avatarUrl: row.avatarUrl, displayNameModerationStatus: row.displayNameModerationStatus } }}
                relation={row.relation}
                remark={remarkMap.get(row.id) || null}
                equippedBadges={equippedBadges.get(row.id) || []}
                equippedBadge={equippedBadges.get(row.id)?.[0] || null}
                since={null}
              />
            ))}
          </ul>
        ) : <Empty text={tab === 'following' ? '还没有关注任何人' : '还没有粉丝'} />)}

      <FriendActivityPanel compact />
    </main>
  )
}

function TabLink({ current, value, children }: { current: RelationTab; value: RelationTab; children: ReactNode }) {
  const active = current === value
  return <Link
    href={value === 'friends' ? '/friends#relations' : `/friends?relation=${value}#relations`}
    aria-current={active ? 'page' : undefined}
    className={`rounded-sm px-3 py-2 text-xs font-black transition ${active ? 'bg-brand-950 text-white shadow-sm' : 'text-brand-700 hover:bg-white'}`}
  >{children}</Link>
}

function Empty({ text }: { text: string }) {
  return <p id="relations" className="scroll-mt-24 rounded-sm border border-sky-100 bg-white/85 p-6 text-center text-sm font-bold text-slate-500">{text}</p>
}

const friendUserSelect = {
  id: true,
  uid: true,
  nickname: true,
  avatarUrl: true,
  usernameModerationStatus: true,
  nicknameModerationStatus: true,
  nicknameViolationDisplay: true,
  Profile: {
    select: {
      displayName: true,
      displayNameModerationStatus: true,
      avatarUrl: true,
    },
  },
} as const

type FriendUserLike = {
  id: string
  uid: number
  nickname: string
  avatarUrl: string | null
  usernameModerationStatus?: string | null
  nicknameModerationStatus?: string | null
  nicknameViolationDisplay?: string | null
  Profile: { displayName: string | null; avatarUrl: string | null; displayNameModerationStatus?: string | null } | null
}

function relationBadge(relation: ConnectionRelation) {
  if (relation === 'MUTUAL') return '互相关注'
  if (relation === 'FOLLOWING') return '已关注'
  if (relation === 'FOLLOW_BACK') return '回关'
  return '关注'
}

function FriendRow({
  user,
  relation,
  remark,
  equippedBadges,
  equippedBadge,
  since,
}: {
  user: FriendUserLike
  relation: ConnectionRelation
  remark: string | null
  equippedBadges: import('@/lib/badge-types').EquippedBadgeView[]
  equippedBadge: import('@/lib/badge-types').EquippedBadgeView | null
  since: Date | null
}) {
  const name = getPublicUserDisplayName(user)
  const avatar = profileImageUrl(user.Profile?.avatarUrl || user.avatarUrl)
  return (
    <li id="relations" className="scroll-mt-24">
      <Link href={`/user/${formatUid(user.uid)}`} className="flex min-h-14 items-center gap-3 rounded-sm border border-sky-100 bg-white/85 px-3 py-2 no-underline">
        <SafeAvatar src={avatar} name={name} uid={user.uid} className="h-10 w-10 shrink-0 rounded-full" />
        <span className="min-w-0 flex-1">
          <UserDisplayName
            name={name}
            uid={user.uid}
            compact
            badges={equippedBadges}
            badge={equippedBadge}
            maxDisplay={2}
            className="text-sm font-black text-brand-950"
          />
          <span className="mt-0.5 block text-xs font-bold text-slate-500">
            UID {formatUid(user.uid)}{remark ? ` · 备注 ${remark}` : ''}{since ? ` · 成为好友 ${since.toLocaleDateString('zh-CN')}` : ''}
          </span>
        </span>
        <span className={`shrink-0 rounded-sm border px-2 py-1 text-xs font-black ${
          relation === 'MUTUAL' ? 'border-brand-700 text-brand-700' : 'border-slate-300 text-slate-500'
        }`}>{relationBadge(relation)}</span>
      </Link>
    </li>
  )
}
