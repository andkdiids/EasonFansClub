import { studioThumbnailView } from '@/lib/studio/thumbnail-view'
import { requireAdminPage } from '@/components/AdminAccess'
import Link from 'next/link'
import { STUDIO_TOOLS, getStudioTool, studioToolStatusLabel } from '@/lib/studio/tools'
import { prisma } from '@/lib/prisma'
import { extractStudioReviewPattern, getStudioReviewMetadata } from '@/lib/studio/review-data'
import { StudioAdminPanel } from './StudioAdminPanel'

export const dynamic = 'force-dynamic'

export default async function AdminStudioPage({ searchParams }: { searchParams: Promise<{ projectId?: string | string[] }> }) {
  await requireAdminPage('/admin/studio', 'studio_manage')
  const params = await searchParams
  const rawProjectId = Array.isArray(params.projectId) ? params.projectId[0] : params.projectId
  const projectId = typeof rawProjectId === 'string' && rawProjectId.trim() ? rawProjectId.trim() : null
  const [total, pending, published, engagement, projects, artists] = await Promise.all([
    prisma.studioProject.count(),
    prisma.studioProject.count({ where: { reviewStatus: 'PENDING' } }),
    prisma.studioProject.count({ where: { visibility: 'PUBLIC', reviewStatus: 'APPROVED' } }),
    prisma.studioProject.aggregate({ _sum: { likeCount: true, favoriteCount: true, viewCount: true } }),
    prisma.studioProject.findMany({ where: { toolSlug: 'beads', reviewStatus: 'PENDING' }, orderBy: { updatedAt: 'desc' }, take: 100, select: { id: true, toolSlug: true, title: true, description: true, reviewStatus: true, visibility: true, thumbnailUrl: true, artistId: true, createdAt: true, updatedAt: true, User: { select: { uid: true, nickname: true } }, data: true } }),
    prisma.artist.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 200, select: { id: true, slug: true, name: true, avatar: true, description: true } }),
  ])
  const rows = projects.map(({ data, ...project }) => {
    const pattern = extractStudioReviewPattern(data)
    return { ...project, thumbnailUrl: studioThumbnailView(project.id, project.thumbnailUrl), toolName: getStudioTool(project.toolSlug)?.name || '创作项目', pattern, metadata: getStudioReviewMetadata(pattern), createdAt: project.createdAt.toISOString(), updatedAt: project.updatedAt.toISOString() }
  })
  return <main className="admin-mobile-page mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-5 sm:py-9">
    <section className="border border-sky-100 bg-white/90 p-6 shadow-sm sm:p-8"><p className="text-sm font-black tracking-[0.18em] text-brand-700">管理后台 · 贝多芬与我</p><h1 className="mt-2 text-3xl font-black text-brand-950 sm:text-4xl">创作平台管理</h1><p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600">工具状态由统一注册表驱动；公开作品必须经过审核，私密项目不会出现在公开访问流程。</p><Link href="/admin/review?type=creation" className="mt-4 inline-flex bg-brand-950 px-4 py-2 text-sm font-black text-white">进入创作审核</Link></section>
    <section aria-label="创作平台统计" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"><div className="flex min-h-[92px] flex-col justify-center border border-sky-100 bg-white/90 p-3 sm:p-4"><span className="text-sm font-black text-slate-500">项目总数</span><strong className="mt-1 block text-3xl font-black text-brand-950">{total}</strong></div><div className="flex min-h-[92px] flex-col justify-center border border-amber-200 bg-amber-50/70 p-3 sm:p-4"><span className="text-sm font-black text-amber-800">待审核</span><strong className="mt-1 block text-3xl font-black text-amber-900">{pending}</strong></div><div className="flex min-h-[92px] flex-col justify-center border border-emerald-200 bg-emerald-50/70 p-3 sm:p-4"><span className="text-sm font-black text-emerald-800">已公开</span><strong className="mt-1 block text-3xl font-black text-emerald-900">{published}</strong></div><div className="flex min-h-[92px] flex-col justify-center border border-rose-200 bg-rose-50/70 p-3 sm:p-4"><span className="text-sm font-black text-rose-800">点赞</span><strong className="mt-1 block text-3xl font-black text-rose-900">{engagement._sum.likeCount || 0}</strong></div><div className="flex min-h-[92px] flex-col justify-center border border-orange-200 bg-orange-50/70 p-3 sm:p-4"><span className="text-sm font-black text-orange-800">收藏</span><strong className="mt-1 block text-3xl font-black text-orange-900">{engagement._sum.favoriteCount || 0}</strong></div><div className="flex min-h-[92px] flex-col justify-center border border-indigo-200 bg-indigo-50/70 p-3 sm:p-4"><span className="text-sm font-black text-indigo-800">浏览</span><strong className="mt-1 block text-3xl font-black text-indigo-900">{engagement._sum.viewCount || 0}</strong></div></section>
    <section className="border border-sky-100 bg-white/90 p-5 sm:p-6"><h2 className="text-lg font-black text-brand-950">工具状态</h2><div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{STUDIO_TOOLS.map((tool) => <div key={tool.slug} className="flex items-center justify-between gap-3 border border-sky-100 bg-sky-50/45 p-3"><div><strong className="block text-sm font-black text-brand-950">{tool.name}</strong><span className="mt-1 block text-xs font-bold text-slate-500">{tool.route}</span></div><span className="text-xs font-black text-brand-700">{studioToolStatusLabel(tool.status)}</span></div>)}</div></section>
    <StudioAdminPanel initialProjects={rows} initialProjectId={projectId} initialArtists={artists} />
  </main>
}
