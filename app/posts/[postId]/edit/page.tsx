import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { BackButton } from '@/components/BackButton'
import { postAttachmentRevision } from '@/lib/post-attachment-edit-order'
import { PostEditForm, type ExistingMedia } from '@/components/PostEditForm'
import { getCurrentUser } from '@/lib/auth'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { mergeForumBoardOptions, normalizeForumBoards } from '@/lib/boards'
import { publicContentImageMarkers } from '@/lib/content-images'
import { isSupabaseStorageUrl, publicImageUrl } from '@/lib/images'
import { toLivePhotoMarker } from '@/lib/live-photo-markers'
import { normalizePostReturnTo, postDetailHref, postEditHref } from '@/lib/post-navigation'
import { prisma } from '@/lib/prisma'
import { loadRejectedPostRecovery } from '@/lib/rejected-post-recovery-draft'
import { rejectedPostNoticeAccess, rejectedPostNoticeLink, rejectedPostOwnerDeadlinePreview } from '@/lib/rejected-post-retention'
import { findPublicPostReferences, findPublicUserMentions, hydrateRichTextReferences } from '@/lib/rich-text-references'
import { validateRichPostContent } from '@/lib/rich-text'

export const dynamic = 'force-dynamic'

export default async function EditPostPage({ params, searchParams }: Readonly<{ params: Promise<{ postId: string }>; searchParams: Promise<{ returnTo?: string; rejectionCycle?: string | string[] }> }>) {
  const { postId } = await params
  const query = await searchParams
  const returnTo = normalizePostReturnTo(query.returnTo)
  const detailHref = postDetailHref(postId, returnTo)
  const user = await getCurrentUser()
  const retentionEnabled = process.env.POST_REJECTION_RETENTION_ENABLED === 'true'
  if (!user) {
    const cycle = typeof query.rejectionCycle === 'string' && /^[0-9]{1,15}$/.test(query.rejectionCycle)
      ? new Date(Number(query.rejectionCycle)) : null
    const loginReturn = retentionEnabled && cycle ? rejectedPostNoticeLink(postId, cycle) : postEditHref(postId, returnTo)
    redirect(`/login?redirect=${encodeURIComponent(loginReturn)}`)
  }

  const post = await prisma.post.findFirst({
    where: { id: postId, isDeleted: false },
    select: {
      id: true,
      title: true,
      content: true,
      richContent: true,
      authorId: true,
      updatedAt: true,
      moderationStatus: true,
      reviewedAt: true,
      rejectionReason: true,
      boardId: true,
      visibility: true,
      Board: { select: { id: true, name: true, slug: true } },
      PostMedia: {
        // Live photos share the same media slots; filtering them out here would
        // drop them from `keepMediaIds` and delete them on the next edit.
        where: { type: { in: ['IMAGE', 'LIVE_PHOTO'] } },
        orderBy: [{sortOrder:'asc'},{id:'asc'}],
        select: { id: true, url: true, sortOrder: true, type: true, livePhotoId: true },
      },
      PostTopic: { select: { Topic: { select: { id: true, name: true } } } },
    },
  })

  if (!post && query.rejectionCycle !== undefined) redirect('/notifications')
  if (!post) notFound()

  const isOwner = post.authorId === user.id
  const noticeAccess = rejectedPostNoticeAccess({
    enabled: retentionEnabled, cycle: query.rejectionCycle, ownerId: post.authorId, viewerId: user.id,
    moderationStatus: post.moderationStatus, reviewedAt: post.reviewedAt,
  })
  if (noticeAccess === 'unavailable') redirect('/notifications')
  const canManagePosts = await hasAdminPermission(user, 'post_manage')
  if (!isOwner && !canManagePosts) {
    return (
      <main className="site-page-main flat-page mx-auto max-w-3xl px-5 py-10">
        <BackButton fallbackHref={detailHref} targetHref={detailHref} />
        <section className="mt-6 rounded-2xl border border-sky-100 bg-white/85 p-8 text-center shadow-sm">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-brand-700">Forbidden</p>
          <h1 className="mt-3 text-2xl font-black text-brand-950">无权编辑该帖子</h1>
          <p className="mt-3 text-sm font-bold leading-7 text-slate-500">只有作者或管理员可以编辑这条帖子。</p>
          <Link href={detailHref} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-brand-700 px-5 text-sm font-black text-white">
            返回帖子
          </Link>
        </section>
      </main>
    )
  }

  const showOwnerRejection = retentionEnabled &&
    isOwner && post.moderationStatus === 'REJECTED' && post.reviewedAt !== null
  const retention = showOwnerRejection ? await prisma.postRejectionRetention.findFirst({
    where: {
      postId: post.id,
      Post: { authorId: user.id, moderationStatus: 'REJECTED', reviewedAt: post.reviewedAt, isDeleted: false },
    },
    select: { rejectedAt: true, recoverableUntil: true, noticeCommittedAt: true },
  }) : null
  const rejectionWindow = rejectedPostOwnerDeadlinePreview({ ...post, isOwner }, retention, new Date())
  if (noticeAccess === 'current' && !rejectionWindow) redirect('/notifications')
  const recovery = rejectionWindow && retention?.noticeCommittedAt ? await loadRejectedPostRecovery(prisma, {
    postId: post.id, authorId: user.id, expectedPostUpdatedAt: post.updatedAt,
    expectedRejectedAt: retention.rejectedAt, expectedNoticeCommittedAt: retention.noticeCommittedAt,
  }) : null
  if (noticeAccess === 'current' && !recovery) redirect('/notifications')
  const saved = recovery?.draft?.snapshot
  const recoverable = recovery && retention?.noticeCommittedAt ? {
    scope: { postUpdatedAt: post.updatedAt.toISOString(), rejectedAt: retention.rejectedAt.toISOString(),
      noticeCommittedAt: retention.noticeCommittedAt.toISOString(), version: recovery.draft?.version ?? null },
    sourceToken: recovery.sourceToken,
    attachmentIds: recovery.source.media.map(item => item.id),
    orderedAttachmentIds: saved?.attachmentIds ?? recovery.source.media.map(item => item.id),
    removedIds: saved?.removedAttachmentIds ?? [],
  } : undefined
  const remainingMinutes = rejectionWindow?.remainingMinutes ?? 0
  const remainingHours = Math.floor(remainingMinutes / 60)
  const remainingText = (remainingHours ? remainingHours + '小时' : '') + (remainingMinutes % 60 ? remainingMinutes % 60 + '分钟' : '')

  const initialMedia: ExistingMedia[] = post.PostMedia.map((media) => ({
    id: media.id,
    url: media.type === 'LIVE_PHOTO' && media.livePhotoId
      ? toLivePhotoMarker(media.livePhotoId)
      : publicImageUrl(media.url) || media.url,
    broken: isSupabaseStorageUrl(media.url),
    livePhotoId: media.type === 'LIVE_PHOTO' ? media.livePhotoId : null,
  }))
  const boardRows = await prisma.board.findMany({
    where: { OR: [{ isActive: true }, { id: post.boardId }] },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, slug: true },
  })
  const boards = mergeForumBoardOptions(boardRows)
  let initialRichContent = saved ? saved.richContent : post.richContent
  const richResult = validateRichPostContent(initialRichContent)
  if (richResult.valid) {
    try {
      initialRichContent = await hydrateRichTextReferences(richResult.value, findPublicPostReferences, findPublicUserMentions)
    } catch (error) {
      console.warn('[posts:edit-rich-content-hydration]', { postId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  return (
    <main className="site-page-main flat-page post-composer-page mx-auto w-full max-w-4xl px-2 pt-3 sm:px-5 sm:pt-8">
      <div>
        {rejectionWindow ? <aside aria-label="重新编辑期限" className="mb-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-200">
          <p>{saved ? '已恢复已保存草稿，可继续编辑。' : remainingMinutes > 0 ? '可在剩余' + remainingText + '内首次保存恢复草稿。' : '首次保存期限已到，仍可按原流程编辑原帖。'}{' '}
          首次保存截止：<time dateTime={rejectionWindow.expiresAt}>{rejectionWindow.deadlineBeijing}（北京时间）</time></p>
          {post.rejectionReason ? <p className="whitespace-pre-wrap">未通过原因：{post.rejectionReason}</p> : null}
        </aside> : null}
        <PostEditForm
          mobileWorkflow
          key={user.id + ':' + post.id + ':' + post.updatedAt.toISOString()}
          postId={post.id}
          viewerId={user.id}
          canEditVideoAttachments={isOwner}
          revision={post.updatedAt.toISOString()}
          attachmentRevision={isOwner && process.env.POST_COMPOSER_MEDIA_ORDER === '1' ? postAttachmentRevision(post.id, post.PostMedia, post) : undefined}
          detailHref={detailHref}
          recovery={recoverable}
          initialTitle={saved?.title ?? post.title}
          initialContent={publicContentImageMarkers(saved?.content ?? post.content)}
          initialRichContent={initialRichContent}
          initialBoardId={saved?.boardId ?? post.boardId}
          initialVisibility={saved?.visibility ?? post.visibility}
          boards={normalizeForumBoards(boards)}
          initialMedia={initialMedia}
          initialTopics={saved ? saved.topicNames.map(name => ({ id: name, name })) : post.PostTopic.map((row) => row.Topic)}
        />
      </div>
    </main>
  )
}
