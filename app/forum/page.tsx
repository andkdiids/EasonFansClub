import { getCurrentUser } from '@/lib/auth'
import { Suspense } from 'react'
import { ForumHome } from '@/components/ForumHome'

export const dynamic = 'force-dynamic'
export const metadata = { title: '小E书' }

export default async function ForumPage() {
  const viewer = await getCurrentUser()
  const viewerScope = viewer ? 'viewer:' + viewer.id : 'guest'
  return <>
    <main className="site-page-main forum-page-main">
      <Suspense fallback={<div className="forum-loading"><div /><div /></div>}><ForumHome viewerScope={viewerScope} /></Suspense>
    </main>
  </>
}
