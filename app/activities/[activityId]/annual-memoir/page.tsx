import { createHash } from 'node:crypto'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { readMemoir } from '@/lib/annual-memoir-report'
import type { MemoirAlbum } from '@/lib/annual-memoir-art'
import { MemoirReader } from './MemoirReader'

export const metadata = { title: '《葡萄成熟时》' }

export default async function Page({ params }: { params: Promise<{ activityId: string }> }) {
  const { activityId } = await params
  const activityUrl = '/activities/' + encodeURIComponent(activityId)
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=' + encodeURIComponent(activityUrl))
  const snapshot = await readMemoir(activityId, user.id)
  if (!snapshot) redirect(activityUrl)
  // Only the chapter coordinate is persisted. The report is always authorized and read above.
  const positionScope = createHash('sha256').update(JSON.stringify([user.id, activityId, snapshot.id, snapshot.templateVersion, snapshot.createdAt.toISOString()])).digest('hex').slice(0, 32)
  return <MemoirReader key={positionScope} activityId={activityId} year={snapshot.year} positionScope={positionScope} initialReport={snapshot.payload as unknown as MemoirAlbum} />
}
