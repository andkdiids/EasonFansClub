import Link from 'next/link'
import { redirect } from 'next/navigation'
import { BadgeYearReview } from '@/components/BadgeYearReview'
import { BadgeCenterTabs } from '@/components/BadgeCenterTabs'
import { getCurrentUser } from '@/lib/auth'
import { getBadgeYearReview } from '@/lib/badge-phase5'

export const dynamic = 'force-dynamic'
export const metadata = { title: '年度回顾 | 私家E院' }

export default async function BadgeYearReviewPage({ searchParams }: { searchParams?: Promise<{ year?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=/badges/year-in-review')
  const params = await searchParams
  const currentYear = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric' }).format(new Date()))
  const year = Number(params?.year || currentYear)
  const review = await getBadgeYearReview(user.id, year, true)
  if (!review) redirect('/badges/year-in-review')
  const isCurrent = year === currentYear

  return <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-5 sm:py-8">
    <section className="badge-center-page space-y-5">
      <header className="badge-center-heading">
        <div><h1>年度回顾</h1><p>{isCurrent ? `${year} 荣誉记录仍在继续。` : `回看 ${year} 年留下的每一枚真实荣誉。`}</p></div>
        <p className="badge-center-heading-stat">{year} <span>荣誉记录</span></p>
      </header>
      <BadgeCenterTabs active="review" />
      {review.availableYears.length ? <nav className="flex flex-wrap gap-2" aria-label="选择年度">{review.availableYears.map((item) => <Link key={item} href={`/badges/year-in-review?year=${item}`} className={`rounded-full border px-3 py-2 text-xs font-black ${item === year ? 'border-brand-700 bg-brand-950 text-white' : 'border-sky-100 bg-white/80 text-brand-700'}`}>{item}</Link>)}</nav> : null}
      <BadgeYearReview key={year} review={review} isCurrent={isCurrent} />
    </section>
  </main>
}
