import Link from 'next/link'
import { requireAdminPage } from '@/components/AdminAccess'
import { prisma } from '@/lib/prisma'
import {
  isPublicationIsolated, POST_PUBLICATION_STAGES, POST_PUBLICATION_ADMIN_PATH, readPublicationFailure,
} from '@/lib/post-publication-operations'

export const dynamic = 'force-dynamic'
const postIdPattern = /^[a-zA-Z0-9_-]{1,100}$/
const when = (time: Date | null) => time?.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) ?? '未执行'

export default async function Page({ searchParams }: { searchParams: Promise<{ postId?: string; queued?: string }> }) {
  const { postId, queued } = await searchParams
  await requireAdminPage(POST_PUBLICATION_ADMIN_PATH, 'post_manage')
  const matching = postId && postIdPattern.test(postId) ? postId : null
  const records = await prisma.postPublicationEvent.findMany({
    where: matching ? { postId: matching } : {
      status: 'FAILED', Post: { scheduledPublishAt: { not: null }, isDeleted: false },
    },
    orderBy: [{ availableAt: 'asc' }, { id: 'asc' }], take: matching ? 1 : 40,
    select: {
      id: true, postId: true, status: true, attempts: true, availableAt: true, lastError: true, completedAt: true,
      Post: { select: { title: true, isDeleted: true, status: true, moderationStatus: true, publicationStatus: true,
        publishedAt: true, scheduledPublishAt: true, User: { select: { uid: true, nickname: true } } } },
    },
  })
  return <main className="mx-auto max-w-4xl space-y-4 px-4 py-7">
    <header className="space-y-2">
      <h1 className="text-xl font-semibold">定时帖子发布异常</h1>
      {matching && <Link href={POST_PUBLICATION_ADMIN_PATH}>查看待处理任务</Link>}
      {queued === '0' && <p>任务已在队列中，或已处理完毕。</p>}
      {queued === '1' && <p role="status">已安排下次任务执行，不会重复发放奖励。</p>}
    </header>
    {!records.length && <p>没有找到待处理的定时帖子任务。</p>}
    {records.map(record => {
      const post = record.Post
      const failure = readPublicationFailure(record.lastError)
      const isolated = record.status === 'FAILED' && isPublicationIsolated(record.availableAt)
      const published = !post.isDeleted && post.status === 'PUBLISHED' && post.moderationStatus === 'APPROVED' && post.publicationStatus === 'PUBLISHED'
      const state = record.status === 'COMPLETED' ? '已恢复' : isolated ? '已暂停自动重试'
        : record.status === 'FAILED' ? '自动重试中' : record.status === 'PROCESSING' ? '正在处理'
          : record.status === 'CANCELLED' ? '已取消' : '等待处理'
      return <article key={record.id} className="space-y-2 rounded-xl border border-current/15 p-4">
        <h2 className="font-semibold"><Link href={POST_PUBLICATION_ADMIN_PATH + '?postId=' + encodeURIComponent(record.postId)}>{post.title}</Link></h2>
        <p>发布用户：{post.User.nickname}（UID {String(post.User.uid).padStart(5, '0')}）</p>
        <p>计划发布：{when(post.scheduledPublishAt)}</p>
        <p>实际发布：{published ? '已发布 · ' + when(post.publishedAt) : '当前不在发布状态'}</p>
        <p>当前处理：{state} · 已重试 {Math.max(0, record.attempts - 1)} 次</p>
        {record.completedAt && <p>处理结束：{when(record.completedAt)}</p>}
        {record.lastError && <>
          <p>失败环节：{POST_PUBLICATION_STAGES[failure.stage]} · {failure.friendly}</p>
          <details><summary>查看诊断信息</summary><pre className="whitespace-pre-wrap break-words">{failure.technical}</pre></details>
        </>}
        {record.status === 'FAILED' && published && post.scheduledPublishAt && <form method="post" action="/api/admin/posts/publication-events">
          <input type="hidden" name="postId" value={record.postId} />
          <button type="submit" className="rounded-md border border-current/20 px-3 py-2">安排重试</button>
        </form>}
      </article>
    })}
  </main>
}
