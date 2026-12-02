import Link from 'next/link'
import { notFound } from 'next/navigation'
import { SafeAvatar } from '@/components/SafeAvatar'
import { UserDisplayName } from '@/components/UserDisplayName'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { profileImageUrl } from '@/lib/images'
import { getCurrentUser } from '@/lib/auth'
import { getProfileConnectionCounts, loadProfileConnections } from '@/lib/profile-connections'
import { prisma } from '@/lib/prisma'
import { formatUid, parseUidParam } from '@/lib/uid'
import { canViewSocialConnections, getProfileVisibility } from '@/lib/user-privacy'
import { unstable_noStore as noStore } from 'next/cache'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type PageProps = {
  params: Promise<{ uid: string }>
  searchParams: Promise<{ tab?: string; page?: string }>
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
  const [counts, list] = await Promise.all([
    getProfileConnectionCounts(owner.id),
    loadProfileConnections(owner.id, kind, page, viewer?.id),
  ])
  const ownerName = getPublicUserDisplayName(owner)
  const ownerAvatar = profileImageUrl(owner.Profile?.avatarUrl || owner.avatarUrl)
  const base = `/user/${formatUid(owner.uid)}/connections`

  return (
    <main className="site-page-main mx-auto w-full max-w-3xl px-4 py-5 sm:px-5 sm:py-6">
      <div className="mb-4 flex items-center gap-3">
        <Link href={`/user/${formatUid(owner.uid)}`} className="grid h-9 w-9 place-items-center rounded-full border border-[var(--border)] text-lg text-[var(--foreground)] no-underline" aria-label="返回个人主页">‹</Link>
        <div className="flex min-w-0 items-center gap-2">
          <SafeAvatar src={ownerAvatar} name={ownerName} uid={owner.uid} className="h-8 w-8 rounded-full" />
          <p className="min-w-0 truncate text-sm font-black text-[var(--foreground)]">{ownerName} 的关系</p>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 rounded-sm border border-[var(--border)] bg-[var(--surface)] p-1">
        <Link
          href={`${base}?tab=following`}
          className={`grid min-h-10 place-items-center rounded-sm text-sm font-black no-underline ${kind === 'following' ? 'bg-[var(--navigation-active)] text-[var(--primary)]' : 'text-[var(--foreground-muted)]'}`}
        >
          关注 {counts.following}
        </Link>
        <Link
          href={`${base}?tab=followers`}
          className={`grid min-h-10 place-items-center rounded-sm text-sm font-black no-underline ${kind === 'followers' ? 'bg-[var(--navigation-active)] text-[var(--primary)]' : 'text-[var(--foreground-muted)]'}`}
        >
          粉丝 {counts.followers}
        </Link>
      </div>

      {list.users.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {list.users.map((user) => {
            const name = getPublicUserDisplayName(user)
            const avatar = profileImageUrl(user.avatarUrl)
            return (
              <li key={user.id}>
                <Link href={`/user/${formatUid(user.uid)}`} className="flex min-h-14 items-center gap-3 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2 no-underline">
                  <SafeAvatar src={avatar} name={name} uid={user.uid} className="h-10 w-10 shrink-0 rounded-full" />
                  <span className="min-w-0 flex-1">
                    <UserDisplayName name={name} uid={user.uid} compact className="text-sm font-black text-[var(--foreground)]" />
                    <span className="mt-0.5 block text-xs font-bold text-[var(--foreground-muted)]">UID {formatUid(user.uid)}</span>
                  </span>
                  {user.relation !== 'SELF' ? (
                    <span className={`shrink-0 rounded-sm border px-2 py-1 text-xs font-black no-underline ${
                      user.relation === 'MUTUAL' ? 'border-[var(--primary)] text-[var(--primary)]'
                        : user.relation === 'FOLLOWING' ? 'border-[var(--border)] text-[var(--foreground-muted)]'
                          : 'border-[var(--primary)] text-[var(--primary)]'
                    }`}>
                      {user.relation === 'MUTUAL' ? '互相关注' : user.relation === 'FOLLOWING' ? '已关注' : user.relation === 'FOLLOW_BACK' ? '回关' : '关注'}
                    </span>
                  ) : null}
                </Link>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="rounded-sm border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm font-bold text-[var(--foreground-muted)]">
          {kind === 'following' ? '还没有关注任何人' : '还没有粉丝'}
        </p>
      )}

      {list.totalPages > 1 ? (
        <nav className="mt-4 flex items-center justify-center gap-3 text-sm font-black" aria-label="关系列表分页">
          {list.page > 1 ? <Link href={`${base}?tab=${kind}&page=${list.page - 1}`} className="rounded-sm border border-[var(--border)] px-3 py-2 no-underline">上一页</Link> : null}
          <span className="text-[var(--foreground-muted)]">{list.page} / {list.totalPages}</span>
          {list.page < list.totalPages ? <Link href={`${base}?tab=${kind}&page=${list.page + 1}`} className="rounded-sm border border-[var(--border)] px-3 py-2 no-underline">下一页</Link> : null}
        </nav>
      ) : null}
    </main>
  )
}
