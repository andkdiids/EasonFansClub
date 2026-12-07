import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { BadgeCenterContent, BadgeCenterPending } from '@/components/BadgeCenterContent'
import { getCurrentUser } from '@/lib/auth'
import { getBadgeTaskCenter } from '@/lib/badge-phase5'

export const dynamic = 'force-dynamic'
export const metadata = { title: '勋章任务 | 私家E院' }

async function Tasks({ userId, scope }: { userId: string; scope: string }) {
  const result = await getBadgeTaskCenter(userId)
  return <BadgeCenterContent scope={scope} cacheKey="tasks" content={{ kind: 'tasks', result }} />
}

export default async function BadgeTasksPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=/badges/tasks')
  const scope = 'user:' + user.id
  return <Suspense fallback={<BadgeCenterPending scope={scope} cacheKey="tasks" />}><Tasks userId={user.id} scope={scope} /></Suspense>
}
