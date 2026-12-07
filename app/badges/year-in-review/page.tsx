import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { BadgeCenterContent, BadgeCenterPending } from '@/components/BadgeCenterContent'
import { getCurrentUser } from '@/lib/auth'
import { getBadgeYearReview } from '@/lib/badge-phase5'

export const dynamic = 'force-dynamic'
export const metadata = { title: '年度回顾 | 私家E院' }

async function Review({ userId, scope, year, currentYear }: { userId: string; scope: string; year: number; currentYear: number }) {
  const review = await getBadgeYearReview(userId, year, true)
  if (!review) redirect('/badges/year-in-review')
  return <BadgeCenterContent scope={scope} cacheKey={'review:' + year} content={{ kind: 'review', review, year, isCurrent: year === currentYear }} />
}

export default async function BadgeYearReviewPage({ searchParams }: { searchParams?: Promise<{ year?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=/badges/year-in-review')
  const params = await searchParams
  const currentYear = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric' }).format(new Date()))
  const year = Number(params?.year || currentYear)
  const scope = 'user:' + user.id
  return <Suspense key={year} fallback={<BadgeCenterPending scope={scope} cacheKey={'review:' + year} />}><Review userId={user.id} scope={scope} year={year} currentYear={currentYear} /></Suspense>
}
