import { prisma } from '@/lib/prisma'
import { ActivitiesListClient } from '@/components/activities/ActivitiesListClient'
import { readActivityDiscovery } from '@/lib/activity-discovery'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { getCurrentUser } from '@/lib/auth'
import { getPublicConcertEvent } from '@/lib/concert-events'
import { getConcertTimelineState } from '@/lib/concert-timeline'
import { ConcertCountdown } from '@/components/concerts/ConcertCountdown'
import Link from 'next/link'
import Image from 'next/image'
import { publicImageUrl } from '@/lib/images'

export const dynamic = 'force-dynamic'

function dateLabel(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value)
  return new Intl.DateTimeFormat('zh-HK', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Hong_Kong' }).format(date)
}

function concertBackgroundImage(value: unknown) {
  if (!value || typeof value !== 'object' || !('backgroundImageUrl' in value)) return null
  const imageUrl = (value as { backgroundImageUrl?: unknown }).backgroundImageUrl
  return publicImageUrl(typeof imageUrl === 'string' ? imageUrl : null)
}

export default async function ActivitiesPage() {
  const [discovery, user] = await Promise.all([
    readActivityDiscovery({ status: 'ONGOING' }),
    getCurrentUser(),
  ])
  const canCheckIn = user ? await hasAdminPermission(user, 'activity_manage').catch(() => false) : false
  const featuredConcert = await prisma.concertEvent.findFirst({ where: { activityCenterVisible: true, status: { in: ['UPCOMING', 'REGISTRATION', 'WAITING_DRAW', 'SHOWING'] } }, orderBy: { updatedAt: 'desc' }, select: { slug: true } }).catch(() => null)
  const concert = featuredConcert ? await getPublicConcertEvent(featuredConcert.slug, user?.id).catch(() => null) : null
  const concertBackgroundUrl = concertBackgroundImage(concert)
  const firstConcertShow = concert?.shows[0]
  const lastConcertShow = concert?.shows[concert.shows.length - 1]
  const concertTimelineState = concert ? getConcertTimelineState(concert.timeline, new Date(concert.serverNow), concert.timezone, concert.status) : null
  // ActivityCard renders each detail link as href={`/activities/${item.id}`}.

  return (
    <>
      <main className="site-page-main flat-page mx-auto max-w-7xl space-y-3 px-4 py-3 sm:px-5">
        <header className="flex min-h-11 items-center justify-between gap-3">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">活动中心</h1>
          {canCheckIn ? <Link href="/activities/checkin" aria-label="扫码核销" title="扫码核销" className="grid size-10 place-items-center rounded-full border border-[var(--border)] text-[var(--foreground)] transition hover:text-[var(--primary)]">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5"><path strokeLinecap="round" strokeLinejoin="round" d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4M3 12h18" /></svg>
          </Link> : null}
        </header>

        {concert ? <Link href={`/concerts/${concert.slug}`} className="group relative isolate block overflow-hidden rounded-2xl bg-slate-950 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)]">
          {concertBackgroundUrl ? <Image src={concertBackgroundUrl} alt="" fill sizes="(max-width: 640px) 100vw, 1280px" className="object-cover" unoptimized /> : null}
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/75 to-slate-950/55" />
          <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-4">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[.22em] text-white/70">限时演唱会专题</p>
              <h2 className="mt-1 text-xl font-black sm:text-2xl">{concert.title}</h2>
              {concert.subtitle ? <p className="mt-1 text-sm text-white/85">{concert.subtitle}</p> : null}
              <p className="mt-2 text-sm text-white/85">{firstConcertShow ? dateLabel(firstConcertShow.date) : '日期待定'}{lastConcertShow ? ` — ${dateLabel(lastConcertShow.date)}` : ''} · {concert.shows.length} 场</p>
              {concertTimelineState ? <div className="mt-2"><ConcertCountdown target={concertTimelineState.target} label={concertTimelineState.countdownLabel || '最近活动节点'} serverNow={concert.serverNow} /></div> : null}
              <p className="mt-1 text-xs text-white/75">{concert.totalWantToGo} 人想看 · {concert.totalHasTicket} 人有票</p>
            </div>
            <span className="shrink-0 text-xs font-semibold text-white/85 transition group-hover:translate-x-0.5">进入专题 →</span>
          </div>
        </Link> : null}
        <ActivitiesListClient initialDiscovery={discovery} isAuthenticated={Boolean(user)} />
      </main>
    </>
  )
}
