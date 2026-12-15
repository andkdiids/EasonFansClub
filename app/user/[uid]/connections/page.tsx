import RelationshipList from './RelationshipList'
import { notFound } from 'next/navigation'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { profileImageUrl } from '@/lib/images'
import { getCurrentUser } from '@/lib/auth'
import { getProfileConnectionCounts, loadProfileConnections } from '@/lib/profile-connections'
import { prisma } from '@/lib/prisma'
import { parseUidParam } from '@/lib/uid'
import { canViewSocialConnections, getProfileVisibility } from '@/lib/user-privacy'
import { unstable_noStore as noStore } from 'next/cache'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type PageProps = {
  params: Promise<{ uid: string }>
  searchParams: Promise<{ tab?: string; page?: string; q?: string }>
}

export default async function ProfileConnectionsPage({ params, searchParams }: PageProps) {
  noStore()
  const { uid } = await params
  const numericUid = parseUidParam(uid)
  if (numericUid === null || numericUid <= 0) notFound()
  const owner = await prisma.user.findFirst({
    where: { uid: numericUid, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: {
      id: true, uid: true, nickname: true, avatarUrl: true,
      usernameModerationStatus: true, nicknameModerationStatus: true, nicknameViolationDisplay: true,
      Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
    },
  })
  if (!owner) notFound()

  const viewer = await getCurrentUser()
  const visibility = await getProfileVisibility(owner.id, viewer?.id)
  // 服务端最终权限校验：隐私开启时旧链接、SSR、缓存都拿不到列表或计数。
  if (!canViewSocialConnections(visibility.settings, visibility.isSelf)) notFound()

  const query = await searchParams
  const kind = query.tab === 'followers' ? 'followers' : 'following'
  const page = Math.max(1, Number(query.page) || 1)
  const initialQuery = query.q?.trim().slice(0,64) || ''
  const [counts, list] = await Promise.all([
    getProfileConnectionCounts(owner.id),
    loadProfileConnections(owner.id, kind, Math.min(100_000, page), viewer?.id, initialQuery),
  ])
  const ownerName = getPublicUserDisplayName(owner)
  const initialList = { ...list, users: list.users.map(user => ({ id: user.id, uid: user.uid, name: getPublicUserDisplayName(user), avatarUrl: profileImageUrl(user.avatarUrl), relation: user.relation })) }
  return <RelationshipList key={owner.id + ':' + (viewer?.id ?? 'guest')} ownerId={owner.id} ownerUid={owner.uid}
    ownerName={ownerName} viewerId={viewer?.id} kind={kind} initialQuery={initialQuery} initialCounts={counts} initialList={initialList} />
}
