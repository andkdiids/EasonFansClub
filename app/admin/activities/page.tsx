import Link from 'next/link'
import { requireAdminPage } from '@/components/AdminAccess'
import { ActivityAdminManager } from '@/app/admin/activities/ActivityAdminManager'
import { activitySelect, serializeActivityRow } from '@/lib/activity-data'
import { prisma } from '@/lib/prisma'
import { topicSuggestionEnabled } from '@/lib/topic-suggestion-visibility'

export const dynamic = 'force-dynamic'

export default async function AdminActivitiesPage({ searchParams }: { searchParams: Promise<{ drafts?: string }> }) {
  await requireAdminPage('/admin/activities', 'activity_manage')
  const select = { ...activitySelect, annualMemoirConfig: { select: { year: true, enabled: true } } } as const
  const regular = await prisma.activity.findMany({
    where:{TopicSuggestionProgram:{is:null}},
    orderBy: [{ status: 'asc' }, { isPinned: 'desc' }, { sortOrder: 'asc' }, { startsAt: 'asc' }, { createdAt: 'desc' }],
    take: 200,
    select,
  })
  const annual = await prisma.activity.findMany({ where: { annualMemoirConfig: { isNot: null }, id: { notIn: regular.map(({ id }) => id) } }, select })
  const activities = [...annual, ...regular]
  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-5 sm:py-9">
      <section className="rounded-[28px] border border-sky-100 bg-white/90 p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 sm:p-8">
        <h1 className="text-3xl font-black text-brand-950 dark:text-slate-100 sm:text-4xl">活动中心管理</h1>
        <p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600 dark:text-slate-300">创建、编辑、预览、发布和取消活动。活动结束状态根据时间动态计算，不需要定时任务；已取消活动会保留历史页面。</p>
        {topicSuggestionEnabled()?<Link href="/admin/activities/suggestions" className="mt-4 mr-3 inline-flex min-h-11 items-center rounded-full border border-sky-200 px-4 py-2 text-sm font-black text-brand-700">建议话题 · 建议 / BUG 投稿管理</Link>:null}
        <Link href="/admin/activities/lottery-records" className="mt-4 inline-flex min-h-10 items-center rounded-full border border-sky-200 px-4 py-2 text-sm font-black text-brand-700">查看话题活动开奖记录</Link>
      </section>
      <ActivityAdminManager initialDrafts={(await searchParams).drafts === '1'}
        annualMemoirs={Object.fromEntries(activities.flatMap((activity) => activity.annualMemoirConfig ? [[activity.id, activity.annualMemoirConfig]] : []))}
        initialActivities={activities.map((activity) => serializeActivityRow(activity, new Date(), true))} />
    </main>
  )
}
