import { parseCalendarDate } from '@/lib/calendar-date'
import { safeDb, withDbTimeout } from '@/lib/db-timeout'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { publicImageUrl } from '@/lib/images'
import { resolveConcertPoster } from '@/lib/music-concert-poster'
import { buildConcertSlugPath } from '@/lib/music-slug'
import { prisma } from '@/lib/prisma'
import { getTodayEventDateParts, getTodayMonthDay, type TodayEventSourceValue, type TodayEventTypeValue } from '@/lib/today'
import { publicModerationText } from '@/lib/content-moderation'

export type TodayEventRecord = {
  id: string
  date: string
  year: number
  month: number
  day: number
  type: TodayEventTypeValue
  title: string
  content: string
  imageUrl: string | null
  previewImageUrl?: string | null
  originalImageUrl?: string | null
  source: TodayEventSourceValue
  reference: string | null
  status: 'APPROVED'
  href: string | null
}

function dateParts(value: Date) {
  return parseCalendarDate(value)
}

function isTodayMonthDay(value: Date, month: number, day: number) {
  const parts = dateParts(value)
  return parts.month === month && parts.day === day
}

function sortTodayEvents(a: TodayEventRecord, b: TodayEventRecord) {
  return b.year - a.year || b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'zh-CN')
}

function readTodayRows<T>(archive: boolean, label: string, operation: Promise<T[]>) {
  return archive ? withDbTimeout(label, operation, 8000) : safeDb(label, operation, [], 8000)
}

function archiveImage(archive: boolean, url: string | null | undefined) {
  return archive ? { previewImageUrl: publicImageVariantUrl(url, 'card'), originalImageUrl: publicImageUrl(url) } : {}
}

async function loadManualTodayEvents(month: number, day: number, archive: boolean) {
  const rows = await readTodayRows(archive,
    'TodayEvent.findMany today.events',
    prisma.todayEvent.findMany({
      where: { month, day, status: 'APPROVED' },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
      select: {
        id: true,
        date: true,
        month: true,
        day: true,
        type: true,
        title: true,
        content: true,
        moderationStatus: true,
        imageUrl: true,
        source: true,
        reference: true,
        status: true,
      },
    }),
  )

  return rows.map((event) => {
    const parts = getTodayEventDateParts(event.date, event.month, event.day)
    return {
      id: event.id,
      date: parts.key,
      year: parts.year,
      month: parts.month,
      day: parts.day,
      type: event.type,
      title: publicModerationText(event.title, event.moderationStatus),
      content: publicModerationText(event.content, event.moderationStatus),
      imageUrl: publicImageVariantUrl(event.imageUrl, 'large'),
      ...archiveImage(archive, event.imageUrl),
      source: event.source,
      reference: event.reference,
      status: 'APPROVED' as const,
      href: null,
    }
  })
}

async function loadAutomaticTodayEvents(month: number, day: number, archive: boolean) {
  const [albums, concerts] = await Promise.all([
    readTodayRows(archive,
      'MusicAlbum.findMany today.auto.albums',
      prisma.musicAlbum.findMany({
        where: { status: 'PUBLISHED', releaseDate: { not: null } },
        orderBy: [{ releaseDate: 'desc' }, { id: 'desc' }],
        take: 5000,
        select: { id: true, name: true, artist: true, releaseDate: true, coverUrl: true },
      }),
    ),
    readTodayRows(archive,
      'MusicConcert.findMany today.auto.concerts',
      prisma.musicConcert.findMany({
        where: { status: 'PUBLISHED', MusicTour: { status: 'PUBLISHED' } },
        orderBy: [{ concertDate: 'desc' }, { id: 'desc' }],
        take: 5000,
        select: {
          id: true,
          title: true,
          concertDate: true,
          city: true,
          venue: true,
          stageType: true,
          posterUrl: true,
          MusicTour: { select: { name: true, posterUrl: true } },
        },
      }),
    ),
  ])

  const albumEvents: TodayEventRecord[] = albums.flatMap((album) => {
    if (!album.releaseDate || !isTodayMonthDay(album.releaseDate, month, day)) return []
    const parts = dateParts(album.releaseDate)
    return [{
      id: `auto-album-${album.id}`,
      date: parts.key,
      year: parts.year,
      month: parts.month,
      day: parts.day,
      type: 'ALBUM',
      title: `《${album.name}》发行`,
      content: `${album.artist}专辑《${album.name}》于${parts.year}年发行。`,
      imageUrl: publicImageVariantUrl(album.coverUrl, 'large'),
      ...archiveImage(archive, album.coverUrl),
      source: 'AUTO',
      reference: 'EasMusic',
      status: 'APPROVED',
      href: `/music/album/${album.id}`,
    }]
  })

  const concertEvents: TodayEventRecord[] = concerts.flatMap((concert) => {
    if (!isTodayMonthDay(concert.concertDate, month, day)) return []
    const parts = dateParts(concert.concertDate)
    const title = concert.title?.trim() || `${concert.MusicTour.name} · ${concert.city}`
    const posterUrl = resolveConcertPoster({ posterUrl: concert.posterUrl, tourPosterUrl: concert.MusicTour.posterUrl }).resolvedPosterUrl
    return [{
      id: `auto-concert-${concert.id}`,
      date: parts.key,
      year: parts.year,
      month: parts.month,
      day: parts.day,
      type: 'CONCERT',
      title,
      content: `${concert.MusicTour.name} · ${concert.city}${concert.venue ? ` · ${concert.venue}` : ''}`,
      imageUrl: publicImageVariantUrl(posterUrl, 'large'),
      ...archiveImage(archive, posterUrl),
      source: 'AUTO',
      reference: 'MusicConcert',
      status: 'APPROVED',
      href: buildConcertSlugPath(concert.MusicTour.name, concert.city, concert.concertDate, concert.stageType),
    }]
  })

  return [...albumEvents, ...concertEvents]
}

async function collectTodayRecords(now: Date, archive: boolean) {
  const { month, day } = getTodayMonthDay(now)
  const [manualEvents, automaticEvents] = await Promise.all([
    loadManualTodayEvents(month, day, archive),
    loadAutomaticTodayEvents(month, day, archive),
  ])
  return [...manualEvents, ...automaticEvents].sort(sortTodayEvents)
}

export function getTodayEventRecords(now = new Date()) {
  return collectTodayRecords(now, false)
}

/** The standalone archive surfaces failed reads instead of mislabelling them as empty days. */
export function getTodayArchiveEventRecords(now: Date) {
  return collectTodayRecords(now, true)
}
