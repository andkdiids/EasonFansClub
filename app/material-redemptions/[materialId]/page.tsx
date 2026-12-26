import type { Metadata } from 'next'
import { loadMaterialShareCardData } from '@/lib/material-share-service'
import { buildPageMetadata } from '@/lib/share-metadata'
import { getCurrentUser } from '@/lib/auth'
import { MaterialRedemptionDetailClient } from './MaterialRedemptionDetailClient'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ materialId: string }> }): Promise<Metadata> {
  const { materialId } = await params
  const data = await loadMaterialShareCardData(materialId)
  const canonical = `/material-redemptions/${encodeURIComponent(materialId)}`
  if (!data) return buildPageMetadata({ canonical, noindex: true })
  return buildPageMetadata({
    title: data.title,
    description: data.description,
    canonical,
    imageUrl: data.image,
  })
}

export default async function MaterialRedemptionDetailPage({ params,searchParams }: { params: Promise<{ materialId: string }>;searchParams:Promise<{reminder?:string|string[]}> }) {
  const { materialId } = await params
  const viewer=await getCurrentUser()
  const source=(await searchParams).reminder
  const reminderSource=typeof source==='string'&&/^[A-Za-z0-9_-]{1,191}$/.test(source)?source:null
  return <MaterialRedemptionDetailClient materialId={materialId} viewerId={viewer?.id??null} reminderSource={reminderSource} />
}
