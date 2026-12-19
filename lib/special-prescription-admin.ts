import { Prisma } from '@prisma/client'
import { getBeijingDateKey, shiftBeijingDateKey } from '@/lib/beijing-time'
import { toPublicMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { readSpecialLyricTitle } from '@/lib/special-prescription-lyric-library'
import { estimateSpecialCost, normalizeLyricTitleKey, parseSpecialPrescription, SpecialPrescriptionError, validateSpecialDate } from '@/lib/special-prescription-policy'

const songSelect = {
  id: true, title: true, artist: true, coverUrl: true, concertVersion: true, trackType: true,
  MusicAlbum: { select: { name: true, coverUrl: true, status: true } },
} satisfies Prisma.MusicSongSelect

function formatSong(row: Prisma.MusicSongGetPayload<{ select: typeof songSelect }>) {
  return { id: row.id, title: row.title, artist: row.artist, album: row.MusicAlbum.name, coverUrl: toPublicMediaUrl(row.coverUrl ?? row.MusicAlbum.coverUrl), version: row.concertVersion || row.trackType, available: row.MusicAlbum.status === 'PUBLISHED' && Boolean(row.title.trim()) }
}

export async function searchSpecialPrescriptionSongs(q: string, offset: number) {
  const where: Prisma.MusicSongWhereInput = { MusicAlbum: { status: 'PUBLISHED' }, title: { not: '' },
    ...(q ? { OR: [
      { title: { contains: q } }, { artist: { contains: q } }, { concertVersion: { contains: q } },
      { MusicAlbum: { name: { contains: q } } },
    ] } : {}),
  }
  const rows = await prisma.musicSong.findMany({ where, select: songSelect, orderBy: [{ title: 'asc' }, { id: 'asc' }], skip: offset, take: 25 })
  return { songs: rows.slice(0, 24).map(formatSong), hasMore: rows.length > 24 }
}

export async function listSpecialPrescriptionDays(offset: number, now = new Date()) {
  const today = getBeijingDateKey(now)
  const [rows, recentDraws] = await Promise.all([
    prisma.specialPrescriptionDay.findMany({ where: { revision: { gt: 0 }, name: { not: null } }, orderBy: { dateKey: 'desc' }, skip: offset, take: 16 }),
    prisma.entertainmentDailyDraw.count({ where: { dateKey: { gte: shiftBeijingDateKey(today, -14), lt: today } } }),
  ])
  const averageClaims = Math.round(recentDraws / 14)
  return { today, averageClaims, hasMore: rows.length > 15, days: rows.slice(0, 15).map((day) => {
    const config = parseSpecialPrescription(day)
    return { ...day, state: !day.enabled ? 'DISABLED' : day.dateKey < today ? 'ENDED' : day.dateKey > today ? 'SCHEDULED' : 'ACTIVE',
      estimate: estimateSpecialCost(config, averageClaims) }
  }) }
}

export async function getSpecialPrescriptionDay(date: unknown) {
  const dateKey = validateSpecialDate(date)
  const day = await prisma.specialPrescriptionDay.findUnique({ where: { dateKey } })
  const locked = Boolean(day?.lockedAt) || (dateKey === getBeijingDateKey() && Boolean(await prisma.entertainmentDailyDraw.findFirst({
    where: { dateKey }, select: { id: true },
  })))
  if (!day?.name) return { day: null, locked, songs: [], unavailableIds: [] }
  const config = parseSpecialPrescription(day)
  if (config.lyricTitleKeys) {
    const songs = []
    const unavailableIds = []
    for (const key of config.lyricTitleKeys) {
      const pool = await readSpecialLyricTitle(prisma, key)
      songs.push({ id: key, title: pool.title, excerptCount: pool.excerpts.length })
      if (!pool.excerpts.length) unavailableIds.push(key)
    }
    return { day, locked, songs, unavailableIds }
  }
  const songs = []
  for (let offset = 0; offset < config.songIds.length; offset += 500) {
    const rows = await prisma.musicSong.findMany({ where: { id: { in: config.songIds.slice(offset, offset + 500) } }, select: songSelect })
    songs.push(...rows.map(formatSong))
  }
  const valid = new Set(songs.filter((song) => song.available).map((song) => song.id))
  return { day, locked, songs, unavailableIds: config.songIds.filter((id) => !valid.has(id)) }
}

export async function getSpecialPrescriptionStats(input: URLSearchParams) {
  const dateKey = validateSpecialDate(input.get('dateKey'))
  const day = await prisma.specialPrescriptionDay.findUnique({ where: { dateKey } })
  if (!day?.name) throw new SpecialPrescriptionError('DAY_NOT_FOUND', 404)
  const config = parseSpecialPrescription(day)
  const offset = Math.max(0, Math.min(60_000, Number(input.get('offset') ?? 0) || 0))
  const uid = input.get('uid')
  const songId = input.get('songId')?.slice(0, 191)
  const points = input.get('points')
  const from = input.get('from')
  const to = input.get('to')
  const parsePositive = (value: string) => {
    if (!/^\d{1,10}$/.test(value) || Number(value) < 1 || Number(value) > 2_147_483_647) throw new SpecialPrescriptionError('INVALID_FILTER')
    return Number(value)
  }
  const asDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|\+08:00)$/.test(value) || Number.isNaN(Date.parse(value))) throw new SpecialPrescriptionError('INVALID_FILTER')
    return new Date(value)
  }
  let titleMatches: string[] | undefined
  if (songId && config.lyricTitleKeys) {
    if (!config.lyricTitleKeys.includes(songId)) throw new SpecialPrescriptionError('INVALID_FILTER')
    const distinct = await prisma.entertainmentDailyDraw.findMany({
      where: { dateKey, specialRevision: day.revision, songTitle: { not: null } }, distinct: ['songTitle'], select: { songTitle: true },
    })
    titleMatches = distinct.flatMap(({ songTitle }) => songTitle && normalizeLyricTitleKey(songTitle) === songId ? [songTitle] : [])
  }
  const where: Prisma.EntertainmentDailyDrawWhereInput = {
    dateKey, specialRevision: day.revision,
    ...(uid ? { User: { uid: parsePositive(uid) } } : {}),
    ...(titleMatches ? { songTitle: { in: titleMatches } } : songId ? { specialSongId: songId } : {}),
    ...(points ? { points: parsePositive(points) } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: asDate(from) } : {}), ...(to ? { lt: asDate(to) } : {}) } } : {}),
  }
  const [raw, draws] = await Promise.all([
    prisma.$queryRaw<Array<{ songId: string | null; title: string | null; issued: bigint; settled: bigint; amount: bigint | null; low: number | null; high: number | null }>>`
      SELECT d.specialSongId AS songId, MIN(d.songTitle) AS title, COUNT(*) AS issued,
        SUM(CASE WHEN p.id IS NOT NULL THEN 1 ELSE 0 END) AS settled, CAST(SUM(p.points) AS SIGNED) AS amount,
        MIN(p.points) AS low, MAX(p.points) AS high
      FROM EntertainmentDailyDraw d
      LEFT JOIN PointLog p ON p.dailyDrawId = d.id AND p.action = 'ENTERTAINMENT_DAILY_DRAW'
        AND p.points = d.points AND p.userId = d.userId
      WHERE d.dateKey = ${dateKey} AND d.specialRevision = ${day.revision}
      GROUP BY d.specialSongId, CASE WHEN d.specialSongId IS NULL THEN d.lyricPrescriptionId ELSE NULL END, CASE WHEN ${Boolean(config.lyricTitleKeys)} THEN d.songTitle ELSE NULL END
    `,
    prisma.entertainmentDailyDraw.findMany({
      where, skip: Math.trunc(offset), take: 31, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, points: true, createdAt: true, songTitle: true, specialSongId: true, userId: true,
        User: { select: { uid: true } }, PointLog: { select: { action: true, points: true, userId: true } } },
    }),
  ])
  const settled = raw.reduce((n, row) => n + Number(row.settled), 0)
  const totalAmount = raw.reduce((n, row) => n + Number(row.amount ?? 0), 0)
  const grouped = raw.map((row) => ({
    songId: row.songId, title: row.title, count: Number(row.settled), ratio: settled ? Number(row.settled) / settled : 0,
    expectedRatio: config.songMode === 'DEFAULT' ? null : 1 / config.songIds.length,
  }))
  const songDetails = config.songMode === 'DEFAULT' ? null : await getSpecialPrescriptionDay(dateKey)
  const distribution = config.lyricTitleKeys
    ? config.lyricTitleKeys.map((key) => {
      const count = grouped.filter((row) => row.title && normalizeLyricTitleKey(row.title) === key).reduce((n, row) => n + row.count, 0)
      return { songId: key, title: songDetails?.songs.find((song) => song.id === key)?.title ?? key, count, ratio: settled ? count / settled : 0, expectedRatio: 1 / config.lyricTitleKeys!.length }
    })
    : songDetails ? config.songIds.map((id) => grouped.find((item) => item.songId === id)
      ?? { songId: id, title: songDetails.songs.find((song) => song.id === id)?.title ?? null, count: 0, ratio: 0, expectedRatio: 1 / config.songIds.length }) : grouped
  return {
    settled, totalAmount, average: settled ? totalAmount / settled : null,
    minimum: settled ? raw.reduce((n, row) => row.low === null ? n : Math.min(n, row.low), Infinity) : null,
    maximum: settled ? raw.reduce((n, row) => row.high === null ? n : Math.max(n, row.high), 0) : null,
    anomalies: raw.reduce((n, row) => n + Number(row.issued) - Number(row.settled), 0),
    distribution,
    draws: draws.slice(0, 30).map((draw) => ({
      id: draw.id, uid: draw.User.uid, time: draw.createdAt, points: draw.points, songTitle: draw.songTitle,
      songId: draw.specialSongId,
      settled: draw.PointLog?.action === 'ENTERTAINMENT_DAILY_DRAW' && draw.PointLog.points === draw.points && draw.PointLog.userId === draw.userId,
    })),
    hasMore: draws.length > 30,
  }
}
