import Link from 'next/link'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { BrandMark } from '@/components/BrandMark'
import { HeroBackground } from '@/components/HeroBackground'
import { ThemeToggle } from '@/components/ThemeToggle'
import { getCurrentUser } from '@/lib/auth'
import { publicImageUrl } from '@/lib/images'
import { getSiteAppearance } from '@/lib/site-config'
import { prisma } from '@/lib/prisma'
import { getPublicConcertEvent } from '@/lib/concert-events'
import { loadWelcomeOptionalData } from '@/lib/welcome-optional-data'
import { RecordingSessionsSpotlight } from '@/components/concerts/RecordingSessionsSpotlight'
import { AnnualMemoirEntry } from '@/components/activities/AnnualMemoirEntry'
import { readMemoirEntry } from '@/lib/annual-memoir-entry'

export const dynamic = 'force-dynamic'

function isPhoneRequest(userAgent: string, clientHint: string | null) {
  return clientHint === '?1' || /Android.*Mobile|iPhone|iPod|Windows Phone/i.test(userAgent)
}

export default async function WelcomePage() {
  const [user, config, requestHeaders, featured] = await Promise.all([
    getCurrentUser(), getSiteAppearance(), headers(),
    loadWelcomeOptionalData('featured-event-query', () => prisma.concertEvent.findFirst({ where: { homepageFeatured: true, status: { in: ['UPCOMING', 'REGISTRATION', 'WAITING_DRAW', 'SHOWING'] } }, orderBy: { updatedAt: 'desc' }, select: { slug: true } })),
  ])
  if (!user) redirect('/login?redirect=%2Fwelcome')
  const memoir = await loadWelcomeOptionalData('annual-memoir-entry', () => readMemoirEntry(undefined, user.id))

  const visual = config.heroVisuals.welcome
  const fallbackImageUrl = config.images.checkinBackgroundUrl || config.images.loginBackgroundUrl
  const hasBackground = Boolean(
    visual.enabled && (visual.mediaUrl || visual.imageUrl || visual.posterUrl || fallbackImageUrl),
  )
  const logoUrl = publicImageUrl(config.images.navLogoUrl || config.images.logoUrl)
  const positionMode = isPhoneRequest(requestHeaders.get('user-agent') || '', requestHeaders.get('sec-ch-ua-mobile')) ? 'mobile' : 'desktop'
  const featuredEvent = featured
    ? await loadWelcomeOptionalData('featured-event-load', () => getPublicConcertEvent(featured.slug, user.id))
    : null

  return (
    <main className="welcome-page">
      <HeroBackground visual={visual} fallbackImageUrl={fallbackImageUrl} priority positionMode={positionMode} />
      {!hasBackground ? <div className="welcome-hero-fallback" /> : null}
      <div className="welcome-overlay" />
      <header className="welcome-header">
        <BrandMark logoUrl={logoUrl} inverse />
        <ThemeToggle className="hero-icon-button" />
      </header>
      <section className="welcome-copy" aria-labelledby="welcome-title">
        <div className="welcome-primary">
          <h1 id="welcome-title">私家E院</h1>
          <p className="hero-community">听见 <span>Eason</span>，也听见自己</p>
          <p className="hero-slogan">NOW IS THE ONLY REALITY.</p>
          <p className="hero-script">C’mon in~</p>
          <Link href="/community" className="hero-primary-button" aria-label="进入社区首页">进入社区 <span aria-hidden>›</span></Link>
        </div>
        {memoir && (memoir.config.activity.isFeatured || memoir.hasSnapshot) && (memoir.state.visible || memoir.hasSnapshot) && <>
          <Link href={'/activities/' + encodeURIComponent(memoir.config.activityId)} className="welcome-memoir-link">
            <span>{memoir.config.year} 年度报告 · {memoir.config.activity.title}</span><span aria-hidden>›</span>
          </Link>
          <div className="welcome-memoir-feature"><AnnualMemoirEntry entry={memoir} /></div>
        </>}
        {featuredEvent ? <div className="mt-4 w-full max-w-xl"><RecordingSessionsSpotlight event={featuredEvent} /></div> : <Link href="/activities" className="mt-4 text-sm font-bold text-white/80 underline underline-offset-4">查看活动中心</Link>}
      </section>
    </main>
  )
}
