import { getCurrentUser } from '@/lib/auth'
import { Suspense } from 'react'
import { ForumHome } from '@/components/ForumHome'
import { getForumHeaderBoards } from '@/lib/forum-header'

export const dynamic = 'force-dynamic'
export const metadata = { title: '小E书' }

export default async function ForumPage() {
  const [viewer, initialBoards] = await Promise.all([getCurrentUser(), getForumHeaderBoards().catch(() => [])])
  const viewerScope = viewer ? 'viewer:' + viewer.id : 'guest'
  return <>
    <main className="site-page-main forum-page-main">
      <Suspense fallback={<div aria-busy="true" />}><ForumHome viewerScope={viewerScope} initialBoards={initialBoards} /></Suspense>
    </main>
  </>
}
