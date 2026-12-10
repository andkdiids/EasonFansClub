import { prisma } from '@/lib/prisma'
import { buildProfilePostWhere } from '@/lib/post-moderation'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { toPublicMediaUrl } from '@/lib/media-url'
import type { ProfilePostGroupView } from '@/lib/profile-post-groups'

/**
 * 合集列表的服务端视图：数量与封面都只从「当前访问者有权查看」的帖子派生。
 * - 他人看不到没有任何可见帖子的空合集；
 * - 未指定封面时用第一篇可见帖子的封面；
 * - 指定封面对应帖子不可见时安全回退，绝不返回私密图片地址；
 * - 不做逐卡片请求：合计 3 次固定查询（合集、分组计数、封面候选）。
 */
export async function loadProfilePostGroupViews({
  ownerId,
  canViewPendingPosts,
  isSelf,
  postWhere,
}: {
  ownerId: string
  canViewPendingPosts: boolean
  isSelf: boolean
  postWhere?: ReturnType<typeof buildProfilePostWhere>
}): Promise<ProfilePostGroupView[]> {
  const groups = await prisma.userPostGroup.findMany({
    where: { userId: ownerId, ...(isSelf ? {} : { visibility: 'PUBLIC' }) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, sortOrder: true, coverPostId: true, description: true, visibility: true },
  })
  if (!groups.length) return []

  const groupIds = groups.map((group) => group.id)
  const visibleWhere = postWhere ?? buildProfilePostWhere(ownerId, canViewPendingPosts)
  const publicRelation = isSelf ? {} : { UserPostGroup: { is: { visibility: 'PUBLIC' as const } } }
  const baseWhere = { ...visibleWhere, ...publicRelation, userPostGroupId: { in: groupIds } }

  const counts = await prisma.post.groupBy({
    by: ['userPostGroupId'],
    where: baseWhere,
    _count: { _all: true },
  })
  const countByGroup = new Map<string, number>()
  for (const row of counts) {
    if (row.userPostGroupId) countByGroup.set(row.userPostGroupId, row._count._all)
  }

  // 一次性取回每组最新的可见帖子（含封面），避免逐合集查询。
  const coverCandidates = await prisma.post.findMany({
    where: baseWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: Math.max(60, groups.length * 20),
    select: {
      id: true,
      userPostGroupId: true,
      PostMedia: {
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
        select: { url: true, thumbnail: true },
      },
    },
  })
  const firstCoverByGroup = new Map<string, string | null>()
  const postIds = new Set<string>()
  for (const post of coverCandidates) {
    postIds.add(post.id)
    const groupId = post.userPostGroupId
    if (!groupId || firstCoverByGroup.has(groupId)) continue
    const media = post.PostMedia[0]
    firstCoverByGroup.set(groupId, media
      ? publicImageVariantUrl(media.thumbnail || media.url, 'card') || toPublicMediaUrl(media.url) || media.url
      : null)
  }

  // 指定封面若不在可见集合中则忽略；只有确实可见的帖子才参与封面解析。
  const explicitCoverIds = groups.map((group) => group.coverPostId).filter((id): id is string => Boolean(id))
  const explicitCovers = explicitCoverIds.length
    ? await prisma.post.findMany({
      where: { id: { in: explicitCoverIds }, ...visibleWhere, ...publicRelation },
      select: {
        id: true,
        userPostGroupId: true,
        PostMedia: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          take: 1,
          select: { url: true, thumbnail: true },
        },
      },
    })
    : []
  const explicitCoverByPost = new Map<string, { groupId: string; coverUrl: string | null }>()
  for (const post of explicitCovers) {
    if (!post.userPostGroupId) continue
    const media = post.PostMedia[0]
    explicitCoverByPost.set(post.id, {
      groupId: post.userPostGroupId,
      coverUrl: media
        ? publicImageVariantUrl(media.thumbnail || media.url, 'card') || toPublicMediaUrl(media.url) || media.url
        : null,
    })
  }

  return groups.flatMap((group) => {
    const postCount = countByGroup.get(group.id) || 0
    // 他人不可见的空合集不展示；本人可以管理空合集。
    if (!isSelf && postCount === 0) return []
    // 指定封面必须同时属于该合集且对当前访问者可见，否则安全回退。
    const explicitCover = group.coverPostId ? explicitCoverByPost.get(group.coverPostId) : undefined
    const coverUrl = explicitCover?.groupId === group.id && explicitCover.coverUrl
      ? explicitCover.coverUrl
      : firstCoverByGroup.get(group.id) || null
    return [{ id: group.id, name: group.name, sortOrder: group.sortOrder, coverUrl, postCount, description: group.description, visibility: group.visibility }]
  })
}
