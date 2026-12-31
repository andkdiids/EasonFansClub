import Link from 'next/link'
import { requireAdminPage } from '@/components/AdminAccess'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { PostVideoSettingsPanel } from '../PostVideoSettingsPanel'
import { safeDb } from '@/lib/db-timeout'
import { listAdminVideoReviewJobs, parseVideoReviewTab, videoReviewTabs, type VideoReviewTab } from '@/lib/web-post-video-admin-queue'

export const dynamic = 'force-dynamic'
const path = '/admin/review/videos'
const labels: Record<VideoReviewTab, string> = {active:'等待／处理中',failed:'处理失败',pending:'待审核',reviewed:'已审核'}
const timestamp = new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'})

export default async function AdminVideoReviewPage({searchParams}: {searchParams: Promise<{tab?: string | string[]; before?: string | string[]}>}) {
  const admin = await requireAdminPage(path)
  const [canViewQueue, canEditSettings] = await Promise.all([
    hasAdminPermission(admin, 'post_manage'), hasAdminPermission(admin, 'site_config_manage'),
  ])
  if (!canViewQueue && !canEditSettings) await requireAdminPage(path, 'post_manage')
  const params = await searchParams
  const tab = parseVideoReviewTab(typeof params.tab === 'string' ? params.tab : undefined)
  const before = typeof params.before === 'string' ? params.before : undefined
  const list = canViewQueue ? await safeDb('adminReview.videoQueue', listAdminVideoReviewJobs(tab, before), null) : null
  return <section className="space-y-4 p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-bold">视频管理</h1>
      <Link href="/admin/review?type=post" prefetch={false} className="text-brand-700">返回帖子审核</Link>
    </header>
    {canEditSettings && <PostVideoSettingsPanel />}
    {canViewQueue && <>
    <h2 className="text-base font-semibold">视频处理记录</h2>
    <nav className="flex flex-wrap gap-2" aria-label="视频状态">
      {videoReviewTabs.map(entry=><Link key={entry} href={path+'?tab='+entry} prefetch={false}
        aria-current={entry===tab?'page':undefined} className={'rounded border px-3 py-2 text-sm '+
          (entry===tab?'border-brand-600 font-bold text-brand-700':'border-slate-300')}>{labels[entry]}</Link>)}
    </nav>
    {!list ? <p role="alert">视频记录暂时无法读取，请稍后刷新重试。</p> : list.items.length === 0 ?
      <p className="text-sm opacity-75">没有符合条件的视频帖子。</p> :
      <ul className="space-y-2">{list.items.map(item => <li key={item.postId} className="rounded border border-slate-300 p-3">
        <p className="break-words font-semibold">{item.title || '未命名帖子'}</p>
        <p className="mt-1 break-words text-sm opacity-80">{item.author}（UID {item.uid}） · {timestamp.format(item.createdAt)}</p>
        <p className="mt-1 text-sm">{tab==='pending'?'待审核':tab==='reviewed'?
          (item.status==='APPROVED'?'审核通过':'审核未通过'):item.stage}</p>
        {item.state==='READY' && <Link prefetch={false} className="mt-2 inline-block text-sm text-brand-700"
          href={'/admin/review?type=post&targetId='+encodeURIComponent(item.postId)}>查看审核详情</Link>}
      </li>)}</ul>}
    <footer className="flex gap-4 text-sm text-brand-700">
      {before && <Link prefetch={false} href={path+'?tab='+tab}>回到第一页</Link>}
      {list?.next && <Link prefetch={false} href={path+'?'+new URLSearchParams({tab,before:list.next})}>下一页</Link>}
    </footer>
    </>}
  </section>
}
