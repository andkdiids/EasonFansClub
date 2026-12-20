import { draftLifecycleEnabled } from '@/lib/post-draft-lifecycle-v2'
import { redirect } from 'next/navigation'
import { PostCreateForm } from '@/components/PostCreateForm'
import { getCurrentUser } from '@/lib/auth'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { mergeForumBoardOptions, normalizeForumBoards } from '@/lib/boards'
import { validPostDraftLocalCopyId } from '@/lib/post-draft'
import { normalizePostReturnTo } from '@/lib/post-navigation'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ board?: string; returnTo?: string; concertShowId?: string; localDraft?: string; draft?: string }> }) {
  const query = await searchParams
  if (query.concertShowId) {
    const show = await prisma.concertShow.findFirst({
      where: { id: query.concertShowId, status: 'SCHEDULED', event: { allowDiscussion: true, status: { in: ['UPCOMING', 'REGISTRATION', 'WAITING_DRAW', 'SHOWING', 'ENDED'] } } },
      select: { id: true, event: { select: { slug: true } } },
    }).catch(() => null)
    if (show) redirect(`/concerts/${show.event.slug}/shows/${show.id}#discussion`)
    redirect('/concerts')
  }
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const lifecycleWrites = draftLifecycleEnabled()
  const lifecycle = lifecycleWrites || !!await prisma.postDraftLifecycle.findFirst({where:{userId:user.id},select:{id:true}})
  const canPostAnnouncement = await hasAdminPermission(user, 'post_manage')
  const initialScheduleNow = new Date().toISOString()
  const boardRows = await prisma.board.findMany({
    where: {
      isActive: true,
      ...(canPostAnnouncement ? {} : { slug: { not: 'announcements' } }),
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    take: 100,
    select: { id: true, name: true, slug: true },
  })
  const boards = mergeForumBoardOptions(boardRows)
  const returnTo = normalizePostReturnTo(query.returnTo)

  return (
    <>
      <main className="site-page-main flat-page post-composer-page mx-auto w-full max-w-4xl px-2 pt-3 sm:px-5 sm:pt-8">
        <PostCreateForm lifecycle={lifecycle} lifecycleWrites={lifecycleWrites} mobileWorkflow boards={normalizeForumBoards(boards)} key={user.id + ':' + (query.localDraft ?? '') + ':' + (query.draft ?? '')} cloudDraftId={query.draft && (lifecycle ? /^[a-z0-9-]{16,64}$/ : /^[a-z0-9]{1,64}$/i).test(query.draft) ? query.draft : undefined} localCopyId={(validPostDraftLocalCopyId(query.localDraft) || query.localDraft === "legacy-local-draft" || query.localDraft === "legacy-conflict-draft") ? query.localDraft : undefined} userId={user.id} author={{ uid: user.uid, nickname: user.nickname, avatarUrl: user.avatarUrl }} release={process.env.DEPLOY_SHA} canScheduleNextDay={canPostAnnouncement} initialScheduleNow={initialScheduleNow} initialBoardSlug={query.board} returnTo={returnTo} />
      </main>
    </>
  )
}
