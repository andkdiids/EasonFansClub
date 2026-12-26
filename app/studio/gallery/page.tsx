import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { normalizeGalleryPage, STUDIO_GALLERY_PAGE_SIZE, studioGalleryHref } from '@/lib/studio/gallery-pagination'
import { StudioGallery } from '@/components/studio/StudioGallery'
import { listPublicStudioProjects } from '@/lib/studio/public'
import { buildPageMetadata } from '@/lib/share-metadata'

export const dynamic = 'force-dynamic'

export function generateMetadata(): Metadata {
  return buildPageMetadata({ title: '创作广场 · 贝多芬与我', description: '浏览贝多芬与我公开分享的创作作品。', canonical: '/studio/gallery' })
}

export default async function StudioGalleryPage({ searchParams }: Readonly<{ searchParams: Promise<{ sort?: string; tool?: string; page?: string }> }>) {
  const [query, viewer] = await Promise.all([searchParams, getCurrentUser()])
  const requestedPage = normalizeGalleryPage(query.page)
  const result = await listPublicStudioProjects({
    sort: query.sort === 'hot' ? 'hot' : 'latest',
    page: requestedPage,
    pageSize: STUDIO_GALLERY_PAGE_SIZE,
    toolSlug: typeof query.tool === 'string' ? query.tool : null,
    viewerId: viewer?.id,
  })
  if (requestedPage !== result.page) redirect(studioGalleryHref(result.sort, result.toolSlug, result.page))
  return <StudioGallery key={JSON.stringify([viewer?.id, result.sort, result.toolSlug, result.page])} initialProjects={result.projects} total={result.total} page={result.page} sort={result.sort} toolSlug={result.toolSlug || 'all'} />
}
