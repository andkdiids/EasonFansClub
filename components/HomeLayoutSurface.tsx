'use client'
import { DecorationSlot } from '@/components/decorations/DecorationSlot'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { createNavigationMemory } from '@/lib/navigation-memory'
import { getPostReturnVisit, POST_RETURN_VISIT_MAX_AGE_MS } from '@/lib/post-return-visit'
import { HomeHero } from '@/components/HomeHero'
import { UiIcon } from '@/components/UiIcon'
import { HomeUpdateModal } from '@/components/HomeUpdateModal'
import { SafeAvatar } from '@/components/SafeAvatar'
import { HomeAnywhereDoorMediaPreview } from '@/components/HomeAnywhereDoorMediaPreview'
import { HomeSpotlightCarousel } from '@/components/HomeSpotlightCarousel'
import { HomeMarketRecommendations } from '@/components/HomeMarketRecommendations'
import { useMusicPlayer, type MusicPreviewTrack } from '@/components/music/MusicPlayerProvider'
import { EasMusicLikeButton } from '@/components/music/EasMusicLikeButton'
import type { HomeAnywhereDoorPost, HomeEntertainmentRanking, HomeEntertainmentRankingMode } from '@/lib/home-data'
import type { HomeUpdate } from '@/lib/home-announcement'
import type { HomepageFeaturedConcert } from '@/lib/homepage-featured-concert'
import type { SiteAppearanceConfig, SiteHeroSlide } from '@/lib/site-config'
import { parseCalendarDate } from '@/lib/calendar-date'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { formatUid } from '@/lib/uid'
import { getHomeDailyPrescriptionDisplay } from '@/lib/home-daily-prescription'
import { getHomeCheckInDisplay } from '@/lib/home-checkin-display'
import type { HomeActivityStatusLabel } from '@/lib/home-activity'
import { getSalonPostDisplayTitle, salonCategoryLabel } from '@/lib/salon-shared'
import { getHomeTodayPageItems, getHomeTodayPageCount, HOME_TODAY_PAGE_SIZE, normalizeHomeTodayIndex } from '@/lib/home-today'

const homeText = {
  goCheckin: '去挂号',
  notCheckedIn: '未挂号',
  loadingStats: '正在读取挂号数据',
  members: 'E院人数',
  todayCheckins: '今日挂号',
  birthdays: '今日生日',
  dailyMusic: 'EasMusic 今日推荐',
  viewDetails: '查看资料',
  preview: '试听 60 秒',
  pausePreview: '暂停试听',
  loadingPreview: '加载中...',
  noMusic: '今日暂时没有可试听的推荐歌曲。',
  noLyrics: '这首歌还没有歌词资料。',
  today: '今日',
  todayMore: '与你常在',
  noToday: '今天还没有历史记录，先留下一个占位。',
  entertainment: '娱乐天空',
  rankingMore: '进入游戏中心',
  rankingBest: '本周最高分',
  noRanking: '暂无成绩，快去挑战吧。',
  rankingLoading: '正在读取本周成绩...',
  rankingUnavailable: '成绩暂时无法读取，请稍后刷新。',
  randomAlbums: '每日推荐专辑',
  albumsMore: '更多',
  noAlbums: '暂无已发布专辑。',
  activityCenter: '活动中心',
  activitiesMore: '查看更多',
  activitiesEmpty: '暂无进行中的活动',
  activityLocationEmpty: '地点待定',
  anywhereDoor: '随意门',
  anywhereDoorMore: '查看',
  anywhereDoorEmpty: '暂时没有最新更新。',
  salon: '沙龙',
  salonMore: '查看更多',
  salonEmpty: '暂无已通过的沙龙作品。',
  dailyPrescription: '每日处方',
  prescriptionPending: '待领取',
  prescriptionClaimed: '已领取',
  prescriptionView: '查看处方',
  prescriptionFee: '挂号费',
  goPrescription: '去领取处方',
  distance: '距今',
  years: '周年',
  loadError: '部分社区内容暂时无法载入，请稍后刷新。',
} as const

const todayTypeLabels: Record<string, string> = {
  ALBUM: '专辑发行',
  SONG: '歌曲发行',
  CAREER: '事业节点',
  CUSTOM: '自定义',
  BIRTHDAY: '生日',
  DEBUT: '出道',
  ROOKIE_CONTEST: '新秀比赛',
  ALBUM_RELEASE: '专辑发行',
  CONCERT: '演唱会',
  AWARD: '获奖',
  OTHER: '其他',
}

type Album = { id: string; name: string; releaseYear: number; coverUrl: string | null; likedByMe: boolean; likeCount: number }
type Stats = { checkIns: { id: string }[] }
type SiteStats = { memberCount: number; todayCheckIns: number; todayBirthdays: number }
type DailyMusic = { id: string; title: string; artist: string; releaseYear: number; lyrics: string | null; coverUrl: string | null; previewUrl: string; previewDuration: number; isFullPlayback: false; likedByMe: boolean; likeCount: number; album: { id: string; name: string; coverUrl: string | null } }
type TodayEvent = { id: string; date: string; year: number; month: number; day: number; type: string; title: string; content: string; imageUrl: string | null; source: 'AUTO' | 'ADMIN'; reference: string | null; status: 'APPROVED'; href: string | null }
type EntertainmentRanking = Omit<HomeEntertainmentRanking, 'status'> & { status: HomeEntertainmentRanking['status'] | 'loading' }
type HomeActivity = { id: string; title: string; coverUrl: string | null; bannerUrl: string | null; locationName: string | null; startsAt: string | null; endsAt: string | null; registrationStartAt: string | null; registrationEndAt: string | null; signupLimit: number | null; signupCount: number; statusLabel: HomeActivityStatusLabel }
type HomeSalonPost = { id: string; category: string; title: string | null; approvedAt: string; thumbnailUrl: string | null }
type Payload = { activities: HomeActivity[]; anywhereDoor: HomeAnywhereDoorPost | null; anywhereDoorItems: HomeAnywhereDoorPost[]; salonPosts: HomeSalonPost[]; albums: Album[]; stats: Stats | null; dailyMusic: DailyMusic | null; siteStats: SiteStats | null; checkedInToday: boolean; todayCheckInCount: number; todayEvents: TodayEvent[]; dailyPrescriptionReward: number | null; entertainmentRanking: EntertainmentRanking | null }

const loadingEntertainmentRanking: EntertainmentRanking = {
  status: 'loading',
  periodType: 'THIS_WEEK',
  timezone: 'Asia/Shanghai',
  rangeKey: 'this-week',
  periodKey: null,
  modes: [],
}

type HomeDevice = 'desktop' | 'mobile'

function useDevice(): HomeDevice {
  const [device, setDevice] = useState<HomeDevice>('desktop')
  useEffect(() => {
    const mobile = matchMedia('(max-width:767px)')
    const update = () => setDevice(mobile.matches ? 'mobile' : 'desktop')
    update()
    mobile.addEventListener('change', update)
    return () => {
      mobile.removeEventListener('change', update)
    }
  }, [])
  return device
}

function excerpt(value: string | null | undefined, length = 70) {
  if (!value) return ''
  return value.length > length ? `${value.slice(0, length)}...` : value
}

function shortDateTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
}

// 历史上的今天日期格式化：YYYY年MM月DD日（月/日零填充，对齐用户要求）。
function formatTodayDate(year: number, month: number, day: number) {
  return `${year}年${String(month).padStart(2, '0')}月${String(day).padStart(2, '0')}日`
}

function yearsFromToday(value: string) {
  const eventDate = parseCalendarDate(value)
  const today = parseCalendarDate(new Date())
  return Math.max(0, today.year - eventDate.year)
}

function EntertainmentScoreUser({ user }: { user: NonNullable<HomeEntertainmentRankingMode['user']> }) {
  const name = user.displayName || user.nickname
  return (
    <>
      <span className="home-entertainment-score-avatar home-entertainment-score-avatar-slot avatar-frame-fit-slot">
        <SafeAvatar src={user.avatarUrl} name={name} uid={user.uid} frameOutset={3} className="home-entertainment-score-avatar-image h-full w-full" textClassName="home-entertainment-score-avatar-fallback" />
      </span>
      <Link href={`/user/${formatUid(user.uid)}`} className="home-entertainment-score-name" title={name}>{name}</Link>
    </>
  )
}

function HomeDailyMusicPreview({ music }: { music: DailyMusic }) {
  const player = useMusicPlayer()
  const isActive = player.track?.id === music.id
  const isPlaying = isActive && player.playing
  const isLoading = isActive && player.loading

  async function toggle() {
    if (!music.previewUrl || player.loading) return
    if (isActive && player.playing) {
      player.pause()
      return
    }
    const track: MusicPreviewTrack = {
      id: music.id,
      songId: music.id,
      title: music.title,
      artist: music.artist,
      albumName: music.album.name,
      coverUrl: music.coverUrl,
      previewUrl: music.previewUrl,
      previewDuration: Math.min(60, music.previewDuration || 60),
      isFullPlayback: false,
    }
    await player.playTrack(track)
  }

  return (
    <button
      type="button"
      className="hero-primary-button home-daily-music-button"
      disabled={!music.previewUrl || isLoading}
      aria-pressed={isPlaying}
      onClick={() => void toggle()}
    >
      {isLoading ? homeText.loadingPreview : isPlaying ? homeText.pausePreview : homeText.preview}
    </button>
  )
}

const homeReturnMemory = createNavigationMemory<Payload>({ ttlMs: POST_RETURN_VISIT_MAX_AGE_MS, maxEntries: 1, maxBytes: 300_000 })

export function HomeLayoutSurface({ siteConfig, slides, announcement, featuredConcert, viewerScope }: { siteConfig: SiteAppearanceConfig; slides: SiteHeroSlide[]; announcement: HomeUpdate | null; featuredConcert?: HomepageFeaturedConcert | null; viewerScope: string }) {
  const device = useDevice()
  const [data, setData] = useState<Payload>({ activities: [], anywhereDoor: null, anywhereDoorItems: [], salonPosts: [], albums: [], stats: null, dailyMusic: null, siteStats: null, checkedInToday: false, todayCheckInCount: 0, todayEvents: [], dailyPrescriptionReward: null, entertainmentRanking: loadingEntertainmentRanking })
  const [failed, setFailed] = useState(false)
  const [isUpdateOpen, setIsUpdateOpen] = useState(false)
  const [todayEventIndex, setTodayEventIndex] = useState(0)
  const [todayPageIndex, setTodayPageIndex] = useState(0)
  const [todayAutoplayReset, setTodayAutoplayReset] = useState(0)
  const [todaySwipeDirection, setTodaySwipeDirection] = useState<'next' | 'previous' | null>(null)
  const [todayEventsLoaded, setTodayEventsLoaded] = useState(false)
  const homeLoadSequence = useRef(0)
  const warmReturn = useRef(false)
  useLayoutEffect(() => {
    homeReturnMemory.open(viewerScope)
    const saved = getPostReturnVisit() && homeReturnMemory.get(viewerScope, 'home')
    warmReturn.current = Boolean(saved)
    if (!saved) return
    setData(saved)
    setTodayEventsLoaded(true)
  }, [viewerScope])
  useLayoutEffect(() => {
    // Capture only when actually opening a linked detail, never persist home data.
    const remember = (event: MouseEvent) => {
      if (!todayEventsLoaded || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !(event.target instanceof Element)) return
      const link = event.target.closest<HTMLAnchorElement>('a[href]')
      if (link?.origin === window.location.origin && /^\/(?:anywhere-door|salon|posts)\/[^/]+$/.test(link.pathname)) {
        homeReturnMemory.put(viewerScope, homeReturnMemory.generationFor(viewerScope), 'home', data)
      }
    }
    document.addEventListener('click', remember, true)
    return () => document.removeEventListener('click', remember, true)
  }, [data, todayEventsLoaded, viewerScope])
  const todayTouchStart = useRef<{ x: number; y: number } | null>(null)
  const todayTouchCurrent = useRef<{ x: number; y: number } | null>(null)
  const fmt = (value: number) => new Intl.NumberFormat('zh-CN').format(value)
  const dailyPrescription = getHomeDailyPrescriptionDisplay(data.dailyPrescriptionReward)
  const dailyMusicCoverUrl = publicImageVariantUrl(data.dailyMusic?.album.coverUrl, 'thumb-sm') || null
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    async function load() {
      const requestId = ++homeLoadSequence.current
      try {
        const response = await fetch('/api/home', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('home request failed')
        const nextData = await response.json() as Payload
        if (!disposed && requestId === homeLoadSequence.current) {
          const nextTodayEvents = Array.isArray(nextData.todayEvents) ? nextData.todayEvents : null
          // The main home payload intentionally keeps entertainment ranking in
          // its own request. Do not let its legacy null field overwrite the
          // independently loaded result.
          setData((current) => ({
            ...nextData,
            activities: nextData.activities || [],
            anywhereDoor: nextData.anywhereDoor || null,
            anywhereDoorItems: Array.isArray(nextData.anywhereDoorItems) ? nextData.anywhereDoorItems.slice(0, 3) : (nextData.anywhereDoor ? [nextData.anywhereDoor] : []),
            salonPosts: nextData.salonPosts || [],
            checkedInToday: typeof nextData.checkedInToday === 'boolean' ? nextData.checkedInToday : Boolean(nextData.stats?.checkIns?.length),
            todayCheckInCount: typeof nextData.todayCheckInCount === 'number' ? nextData.todayCheckInCount : nextData.siteStats?.todayCheckIns ?? 0,
            dailyPrescriptionReward: nextData.dailyPrescriptionReward ?? null,
            todayEvents: nextTodayEvents ?? current.todayEvents,
            entertainmentRanking: current.entertainmentRanking,
          }))
          if (nextTodayEvents) setTodayEventsLoaded(true)
          setFailed(false)
        }
      } catch (error) {
        if (!disposed && requestId === homeLoadSequence.current && !(error instanceof Error && error.name === 'AbortError')) setFailed(true)
      }
    }
    async function loadEntertainmentRanking() {
      try {
        const response = await fetch('/api/home/entertainment-ranking', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) {
          if (!disposed) setData((current) => ({ ...current, entertainmentRanking: { ...loadingEntertainmentRanking, status: 'unavailable' } }))
          return
        }
        const nextData = await response.json() as { entertainmentRanking?: Payload['entertainmentRanking'] }
        if (!disposed) setData((current) => ({ ...current, entertainmentRanking: nextData.entertainmentRanking || { ...loadingEntertainmentRanking, status: 'unavailable' } }))
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          if (!disposed) setData((current) => ({ ...current, entertainmentRanking: { ...loadingEntertainmentRanking, status: 'unavailable' } }))
          if (process.env.NODE_ENV === 'development') console.debug('[home entertainment ranking]', error)
        }
      }
    }
    const refresh = () => {
      if (document.visibilityState !== 'hidden') {
        void load()
        void loadEntertainmentRanking()
      }
    }
    if (!warmReturn.current) { void load(); void loadEntertainmentRanking() }
    window.addEventListener('checkin:completed', refresh)
    window.addEventListener('user:points-updated', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      controller.abort()
      window.removeEventListener('checkin:completed', refresh)
      window.removeEventListener('user:points-updated', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  useEffect(() => {
    if (process.env.NODE_ENV !== 'development' || !data.dailyMusic) return
    console.log('album cover url', dailyMusicCoverUrl)
    if (!dailyMusicCoverUrl) console.log('album cover missing')
  }, [data.dailyMusic, dailyMusicCoverUrl])

  const todayPageCount = getHomeTodayPageCount(data.todayEvents.length)

  useEffect(() => {
    setTodayEventIndex((current) => normalizeHomeTodayIndex(current, data.todayEvents.length))
    setTodayPageIndex((current) => normalizeHomeTodayIndex(current, data.todayEvents.length, HOME_TODAY_PAGE_SIZE))
    if (data.todayEvents.length <= 2) return
    const timer = window.setInterval(() => {
      if (device === 'desktop') {
        setTodayPageIndex((current) => (current + 1) % todayPageCount)
      } else {
        setTodayEventIndex((current) => (current + 1) % data.todayEvents.length)
      }
    }, 5000)
    return () => window.clearInterval(timer)
  }, [data.todayEvents.length, device, todayPageCount, todayAutoplayReset])

  const homeDataLoaded = Boolean(data.siteStats)
  const checkinDisplay = getHomeCheckInDisplay({ loaded: homeDataLoaded, checkedInToday: data.checkedInToday, todayCheckInCount: data.todayCheckInCount })
  const checkinStateClass = checkinDisplay.status === 'loading' ? 'is-loading' : checkinDisplay.status === 'checked-in' ? 'is-checked' : 'is-not-checked'
  const safeTodayEventIndex = normalizeHomeTodayIndex(todayEventIndex, data.todayEvents.length)
  const todayEvent = data.todayEvents[safeTodayEventIndex] || null
  const desktopTodayPage = useMemo(() => getHomeTodayPageItems(data.todayEvents, todayPageIndex), [data.todayEvents, todayPageIndex])
  const desktopTodayEvents = desktopTodayPage.items
  const safeTodayPageIndex = desktopTodayPage.pageIndex

  const handleTodayTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    todayTouchStart.current = { x: touch.clientX, y: touch.clientY }
    todayTouchCurrent.current = { x: touch.clientX, y: touch.clientY }
    setTodaySwipeDirection(null)
  }

  const handleTodayTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    if (!todayTouchStart.current || event.touches.length !== 1) return
    const touch = event.touches[0]
    todayTouchCurrent.current = { x: touch.clientX, y: touch.clientY }
  }

  const handleTodayTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = todayTouchStart.current
    todayTouchStart.current = null
    const current = todayTouchCurrent.current
    todayTouchCurrent.current = null
    if (!start) return
    const eventCount = data.todayEvents.length
    if (eventCount < 2) return
    const touch = event.changedTouches[0]
    const endX = current?.x ?? touch?.clientX ?? start.x
    const endY = current?.y ?? touch?.clientY ?? start.y
    const deltaX = endX - start.x
    const deltaY = endY - start.y
    const swipeThreshold = 48
    if (Math.abs(deltaX) < swipeThreshold || Math.abs(deltaX) <= Math.abs(deltaY)) return
    setTodaySwipeDirection(deltaX < 0 ? 'next' : 'previous')
    setTodayEventIndex((currentIndex) => (currentIndex + (deltaX < 0 ? 1 : -1) + eventCount) % eventCount)
    setTodayAutoplayReset((current) => current + 1)
  }

  const renderDailyMusicPanel = () => (
    <section className="community-panel music-panel home-daily-music-panel sd-anchor" aria-label="EasMusic 今日推荐"><DecorationSlot name="card-corner" />
      <header><h2>{homeText.dailyMusic}</h2><Link href={data.dailyMusic ? `/music/song/${data.dailyMusic.id}` : '/music'} className="home-module-entry">{homeText.viewDetails} {'>>'}</Link></header>
      {data.dailyMusic ? <div className="home-daily-music">
        <div className="home-daily-music-cover">
          {dailyMusicCoverUrl ? <Image src={dailyMusicCoverUrl} alt={`${data.dailyMusic.title} album cover`} fill sizes="(max-width: 767px) 64px, 72px" priority className="object-cover" onError={() => { if (process.env.NODE_ENV === 'development') console.log('album cover load failed', dailyMusicCoverUrl) }} /> : <span aria-hidden="true">♫</span>}
        </div>
        <div className="home-daily-music-copy">
          <span>{data.dailyMusic.artist}</span>
          <h3>{data.dailyMusic.title}</h3>
          <p>{data.dailyMusic.album.name} · {data.dailyMusic.releaseYear}</p>
          <div className="home-daily-music-lyrics">{data.dailyMusic.lyrics || homeText.noLyrics}</div>
          <HomeDailyMusicPreview music={data.dailyMusic} />
        </div>
        <EasMusicLikeButton type="song" targetId={data.dailyMusic.id} initialLiked={data.dailyMusic.likedByMe} initialCount={data.dailyMusic.likeCount} loggedIn variant="inline" className="home-daily-music-like-button" containerClassName="home-daily-music-like" />
      </div> : <p className="community-empty">{homeText.noMusic}</p>}
    </section>
  )

  const renderEntertainmentPanel = () => {
    const ranking = data.entertainmentRanking
    return (
      <section className="community-panel home-entertainment-panel" aria-label="Entertainment ranking">
        <header><h2>{homeText.entertainment}</h2><Link href="/games" className="home-module-entry">{homeText.rankingMore} {'>>'}</Link></header>
        <div className="home-entertainment-content">
          {ranking?.status === 'loading' ? <p className="community-empty home-entertainment-empty">{homeText.rankingLoading}</p> : null}
          {ranking?.status === 'unavailable' ? <p className="community-empty home-entertainment-empty">{homeText.rankingUnavailable}</p> : null}
          {ranking && ranking.status !== 'loading' && ranking.status !== 'unavailable' ? (
            <div className="home-entertainment-ranking-list" aria-label="本周各模式最高分">
              <p className="home-entertainment-ranking-caption">{homeText.rankingBest}</p>
              <div className="home-entertainment-ranking-head" aria-hidden="true"><span>模式</span><span>玩家</span><span>分数</span></div>
              {ranking.modes.map((item) => (
                <div className="home-entertainment-mode-score" key={item.key}>
                  <span className="home-entertainment-mode-label">{item.gameName}{item.modeLabel ? ` · ${item.modeLabel}` : ''}</span>
                  <div className="home-entertainment-player-cell home-entertainment-score-cell">
                    {item.user && item.score !== null ? <EntertainmentScoreUser user={item.user} /> : <span className="home-entertainment-mode-empty">{item.status === 'unavailable' ? '暂时无法读取' : '暂无成绩'}</span>}
                  </div>
                  <strong className="home-entertainment-mode-score-value">{item.score !== null ? <>{fmt(item.score)} <small>分</small></> : '—'}</strong>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    )
  }

  // 今日模块：≤2 条直接展开为普通列表；桌面端 >2 条显示双卡轮播，移动端保留单卡轮播。
  const renderTodayPanel = () => {
    const events = data.todayEvents
    const renderTodayEventCard = (event: TodayEvent, onAnimationEnd?: () => void) => (
      <Link key={event.id} href={event.href || '/today'} onAnimationEnd={onAnimationEnd} className="home-today-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 6, padding: '12px 14px', border: '1px solid var(--border)', background: 'var(--surface-subtle)', color: 'var(--foreground)', textDecoration: 'none' }}>
        <div className="home-today-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <time className="text-[11px] font-bold whitespace-nowrap text-sky-700" style={{ display: 'block', whiteSpace: 'nowrap' }}>{formatTodayDate(event.year, event.month, event.day)}</time>
          <b className="text-[11px] font-bold whitespace-nowrap text-slate-500" style={{ display: 'block', whiteSpace: 'nowrap' }}>{homeText.distance} {yearsFromToday(event.date)} {homeText.years}</b>
        </div>
        <strong className="home-today-title block text-sm font-bold leading-snug break-words" style={{ display: 'block', minWidth: 0, overflowWrap: 'anywhere' }}>{event.title}</strong>
        <small className="home-today-desc block truncate text-[11px] text-slate-500" style={{ display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{todayTypeLabels[event.type] || event.type} · {excerpt(event.content, 46)}</small>
      </Link>
    )
    return (
      <section className="community-panel concert-panel home-first-row-panel home-today-panel" aria-label="Today in history">
        <header><h2>{homeText.today}</h2><Link href="/today" className="home-module-entry">{homeText.todayMore} {'>>'}</Link></header>
        <div className="home-today-content" aria-busy={!todayEventsLoaded}>
          <div className="home-today-content-viewport">
            {events.length === 0 ? (todayEventsLoaded ? <p className="community-empty home-today-empty">{homeText.noToday}</p> : null) : events.length <= 2 ? (
              <div className="home-today-list">{events.map((event) => renderTodayEventCard(event))}</div>
            ) : device === 'desktop' ? (
              <div className="home-today-desktop-carousel">{desktopTodayEvents.map((event) => renderTodayEventCard(event))}</div>
            ) : (
              <div className="home-today-mobile-carousel" data-swipe-direction={todaySwipeDirection || undefined} onTouchStart={handleTodayTouchStart} onTouchMove={handleTodayTouchMove} onTouchEnd={handleTodayTouchEnd} onTouchCancel={handleTodayTouchEnd}>
                {todayEvent ? renderTodayEventCard({ ...todayEvent, href: todayEvent.href || '/today' }, () => setTodaySwipeDirection(null)) : null}
              </div>
            )}
          </div>
          {events.length > 2 ? <div className="home-today-pagination-footer">
            {device === 'desktop' ? (
              <div className="home-today-desktop-carousel-controls" aria-label="今日事件分页控制"><button type="button" onClick={() => setTodayPageIndex((current) => normalizeHomeTodayIndex(current - 1, events.length, HOME_TODAY_PAGE_SIZE))} aria-label="上一页">←</button>{Array.from({ length: todayPageCount }, (_, pageIndex) => <button key={pageIndex} type="button" className={pageIndex === safeTodayPageIndex ? 'is-active' : ''} onClick={() => setTodayPageIndex(pageIndex)} aria-label={'查看第 ' + (pageIndex + 1) + ' 页'}>●</button>)}<button type="button" onClick={() => setTodayPageIndex((current) => normalizeHomeTodayIndex(current + 1, events.length, HOME_TODAY_PAGE_SIZE))} aria-label="下一页">→</button></div>
            ) : (
              <div className="home-today-carousel-controls" aria-label="今日事件轮播控制"><button type="button" onClick={() => setTodayEventIndex((current) => normalizeHomeTodayIndex(current - 1, events.length))} aria-label="上一条">←</button>{events.map((event, index) => <button key={event.id} type="button" className={index === safeTodayEventIndex ? 'is-active' : ''} onClick={() => setTodayEventIndex(index)} aria-label={`查看第 ${index + 1} 条`}>●</button>)}<button type="button" onClick={() => setTodayEventIndex((current) => normalizeHomeTodayIndex(current + 1, events.length))} aria-label="下一条">→</button></div>
            )}
          </div> : null}
        </div>
      </section>
    )
  }

  const renderActivityCenterPanel = () => (
    <section className="community-panel concert-panel home-full-panel home-activities-section" aria-label={homeText.activityCenter}>
      <header><h2>{homeText.activityCenter}</h2><Link href="/activities" className="home-module-entry">{homeText.activitiesMore} {'>>'}</Link></header>
      {data.activities.length ? <div className="home-concert-grid home-activity-grid">
        {data.activities.map((activity) => {
          const posterUrl = activity.coverUrl || activity.bannerUrl
          return <Link key={activity.id} href={`/activities/${activity.id}`} className="home-concert-card home-activity-card">
            <span className="home-concert-cover">{posterUrl ? <Image src={posterUrl} alt={`${activity.title} 海报`} fill sizes="52px" loading="lazy" className="object-cover object-center" /> : '活动'}</span>
            <span className="home-concert-copy home-activity-copy">
              <strong className="home-activity-title">{activity.title}</strong>
              <time>{shortDateTime(activity.startsAt) || '时间待定'}</time>
              <small className="home-activity-location">{activity.locationName || homeText.activityLocationEmpty}</small>
              <small className="home-activity-status">{activity.statusLabel}</small>
            </span>
          </Link>
        })}
      </div> : <p className="community-empty home-activity-empty">{homeText.activitiesEmpty}</p>}
    </section>
  )

  const renderAnywhereDoorPanel = () => {
    const posts = data.anywhereDoorItems?.length ? data.anywhereDoorItems : (data.anywhereDoor ? [data.anywhereDoor] : [])
    return <section className="community-panel home-first-row-panel home-anywhere-door-section" aria-label={homeText.anywhereDoor}>
      <header><h2>{homeText.anywhereDoor}</h2><Link href="/anywhere-door" className="home-module-entry">{homeText.anywhereDoorMore} {'>>'}</Link></header>
      {posts.length ? <HomeSpotlightCarousel label={homeText.anywhereDoor} slides={posts} swipeEnabled render={post => {
        return <article className="home-anywhere-door-item home-spotlight-story">
          <Link href={post.href} className="home-spotlight-copy"><strong>{post.title}</strong><small>@{post.authorUsername}</small></Link>
          {post.media.length ? <div className="home-spotlight-media"><HomeAnywhereDoorMediaPreview media={post.media} mediaCount={post.mediaCount} title={post.title} href={post.href} /></div> : null}
          <time className="home-spotlight-date" dateTime={post.publishedAt}>{shortDateTime(post.publishedAt)}</time>
        </article>
      }} /> : <p className="community-empty home-first-row-empty">{homeText.anywhereDoorEmpty}</p>}
    </section>
  }

  const renderSalonPanel = () => (
    <section className="community-panel home-first-row-panel home-salon-panel" aria-label={homeText.salon}>
      <header><h2>{homeText.salon}</h2><Link href="/salon" className="home-module-entry">{homeText.salonMore} {'>>'}</Link></header>
      {data.salonPosts.length ? <HomeSpotlightCarousel label={homeText.salon} slides={data.salonPosts} render={post => {
        const categoryLabel = salonCategoryLabel(post.category) || '沙龙作品'
        const title = getSalonPostDisplayTitle({ title: post.title, content: null })
        return <div className="home-salon-content"><Link href={'/salon/' + post.id} className="home-salon-item home-spotlight-story">
          {post.thumbnailUrl ? <span className="home-salon-thumb home-spotlight-media">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={post.thumbnailUrl} alt={title} loading="lazy" decoding="async" />
          </span> : device === 'desktop' ? <span className="home-salon-thumb home-spotlight-media home-salon-text-preview" aria-hidden="true">文字作品</span> : null}
          <span className="home-salon-copy home-spotlight-copy"><strong>{title}</strong><small>{categoryLabel}</small></span>
        </Link></div>
      }} /> : <p className="community-empty home-first-row-empty">{homeText.salonEmpty}</p>}
    </section>
  )
  return (
    <div className="community-home sd-anchor"><DecorationSlot name="home" />
      <HomeHero
        slides={slides}
        siteName={siteConfig.text.siteName}
        buttonColor={siteConfig.colors.button}
        styleConfig={siteConfig.heroStyle}
        visual={siteConfig.heroVisuals.home}
        defaultTitle={siteConfig.text.homeSubtitle}
        featuredConcert={featuredConcert}
      />
      <div id="community-content" className="community-content">
        {announcement ? <>
          <button
            type="button"
            className="community-announcement"
            aria-haspopup="dialog"
            aria-expanded={isUpdateOpen}
            onClick={() => setIsUpdateOpen(true)}
          >
            <strong>📢 私家E院近期更新</strong>
            <span>最近更新：{excerpt(announcement.title || announcement.content)}</span>
          </button>
          {isUpdateOpen ? <HomeUpdateModal update={announcement} onClose={() => setIsUpdateOpen(false)} /> : null}
        </> : null}
        {failed ? <p className="community-error">{homeText.loadError}</p> : null}

        <div className="home-first-row" aria-label="首页第一行">
        <div className="home-first-column">
        <section className="community-stats home-checkin-stats home-first-row-data home-mobile-status-overview" aria-label="E院数据与挂号状态">
          <div className="stat-members"><span className="home-status-icon" aria-hidden="true"><UiIcon name="friends" /></span><span>{homeText.members}</span><strong>{data.siteStats ? fmt(data.siteStats.memberCount) : '—'}</strong></div>
          <Link href="/checkin" className={`stat-registration ${checkinStateClass}`}>
            <span className="home-status-icon" aria-hidden="true"><UiIcon name={checkinDisplay.status === "checked-in" ? "check" : "calendar"} /></span>
            {checkinDisplay.status === 'checked-in' ? (
              <div className="stat-total stat-registration-total" data-status-complete aria-label="今日挂号人数">
                <span>{homeText.todayCheckins}</span>
                <strong>{fmt(checkinDisplay.todayCheckInCount)}</strong>
              </div>
            ) : checkinDisplay.status === 'not-checked-in' ? (
              <div className="stat-checkin stat-registration-cta">
                <span>{homeText.todayCheckins}</span>
                <strong><span className="home-status-desktop-only">{homeText.notCheckedIn}</span><span className="home-status-mobile-only">{homeText.goCheckin}</span></strong>
                <small className="home-status-desktop-only">{homeText.goCheckin} →</small>
              </div>
            ) : (
              <div className="stat-total stat-registration-total">
                <span>{homeText.todayCheckins}</span>
                <strong>—</strong>
                <small className="home-status-desktop-only">{homeText.loadingStats}</small>
              </div>
            )}
          </Link>
          <div className="stat-birthdays"><span className="home-status-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d="M4 13h16v6H4zm2 0v-3h12v3M3 21h18M8 10V7m4 3V7m4 3V7M8 4h.01M12 3h.01M16 4h.01M4 15c2 0 2 1 4 1s2-1 4-1 2 1 4 1 2-1 4-1"/></svg></span><span>{homeText.birthdays}</span><strong>{data.siteStats ? fmt(data.siteStats.todayBirthdays) : '—'}</strong></div>
          <Link href="/games/daily-prescription" className="stat-prescription" data-status-complete={dailyPrescription.status === "claimed" || undefined}>
            <span className="home-status-icon" aria-hidden="true"><UiIcon name="log" /></span>
            <span>{homeText.dailyPrescription}</span>
            {dailyPrescription.status === 'claimed' ? <>
              <strong className="home-status-reward">+{fmt(dailyPrescription.points)} <span className="home-status-desktop-only">{homeText.prescriptionFee}</span></strong>
              <small className="home-status-desktop-only">{homeText.prescriptionClaimed} / {homeText.prescriptionView} →</small>
            </> : <>
              <strong>{homeText.prescriptionPending}</strong>
              <small className="home-status-desktop-only">{homeText.goPrescription} →</small>
            </>}
          </Link>
        </section>
          {renderTodayPanel()}
        </div>

        <div className="home-primary-columns home-first-row-panels">
          {device === 'desktop' ? <div className="home-activity-stack">
            {renderActivityCenterPanel()}
            {renderDailyMusicPanel()}
          </div> : null}
          {renderAnywhereDoorPanel()}
          {renderSalonPanel()}
        </div>
        </div>

        <div className="home-secondary-content">
        <div className="home-secondary-columns">
          {renderEntertainmentPanel()}
          {device === 'mobile' ? renderDailyMusicPanel() : null}
          {device === 'mobile' ? renderActivityCenterPanel() : null}
          <HomeMarketRecommendations viewerScope={viewerScope} />
        </div>

        <section className="community-panel music-panel home-full-panel home-albums-section" aria-label="每日推荐专辑">
          <header><h2>{homeText.randomAlbums}</h2><Link href="/music/albums">{homeText.albumsMore} →</Link></header>
          <div className="album-strip home-album-strip">
            {data.albums.slice(0, device === 'mobile' ? 3 : data.albums.length).map((album) => <article key={album.id} className="home-album-card">
              <Link href={`/music/album/${album.id}`} className="home-album-link">
                <span>{album.coverUrl ? <Image src={publicImageVariantUrl(album.coverUrl, 'thumb-sm') || album.coverUrl} alt={`${album.name} album cover`} fill sizes="(max-width:767px) 35vw, 130px" loading="lazy" className="object-cover" /> : '♫'}</span>
              </Link>
              <div className="home-album-meta-row">
                <Link href={`/music/album/${album.id}`} className="home-album-info">
                  <strong>{album.name}</strong><small>{album.releaseYear}</small>
                </Link>
                <EasMusicLikeButton type="album" targetId={album.id} initialLiked={album.likedByMe} initialCount={album.likeCount} loggedIn variant="inline" className="home-album-like-button" containerClassName="home-album-like" />
              </div>
            </article>)}
            {!data.albums.length && !failed ? <p className="community-empty">{homeText.noAlbums}</p> : null}
          </div>
        </section>
        </div>
      </div>
    </div>
  )
}
