import type { Metadata } from 'next'
import { Suspense } from 'react'
import { BadgeCenterContent, BadgeCenterPending } from '@/components/BadgeCenterContent'
import { getCurrentUser } from '@/lib/auth'
import { getBadgeExhibitionGallery } from '@/lib/badge-service'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: '勋章展览馆 | 私家E院',
  description: '在私家E院查看所有荣誉藏品与自己的勋章收藏。',
}

async function Gallery({ viewerId, viewerUid, scope }: { viewerId: string | null; viewerUid: number | null; scope: string }) {
  const gallery = await getBadgeExhibitionGallery(viewerId)
  return <BadgeCenterContent scope={scope} cacheKey="all" equipmentOwner={viewerId && viewerUid !== null ? { id: viewerId, uid: viewerUid } : undefined} content={{ kind: 'all', gallery }} />
}

export default async function BadgeMuseumPage() {
  const viewer = await getCurrentUser()
  const scope = viewer ? 'user:' + viewer.id : 'anonymous'
  return <Suspense fallback={<BadgeCenterPending scope={scope} cacheKey="all" />}><Gallery viewerId={viewer?.id ?? null} viewerUid={viewer?.uid ?? null} scope={scope} /></Suspense>
}
