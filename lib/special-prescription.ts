import { randomInt } from 'node:crypto'
import { Prisma, type SpecialPrescriptionDay } from '@prisma/client'
import { getBeijingDateKey } from '@/lib/beijing-time'
import { prisma } from '@/lib/prisma'
import { missingSpecialLyricTitles, readSpecialLyricTitle } from '@/lib/special-prescription-lyric-library'
import { drawDailyPrescriptionReward } from '@/lib/entertainment-rewards'
import { parseSpecialPrescription, pickSpecialFee, pickSpecialSongId, specialPrescriptionTitleWritesEnabled, SpecialPrescriptionError, validateSpecialDate } from '@/lib/special-prescription-policy'

const SONG_SELECT = {
  id: true,
  title: true,
  artist: true,
  coverUrl: true,
  lyrics: true,
  concertVersion: true,
  trackType: true,
  MusicAlbum: { select: { name: true, coverUrl: true, status: true } },
} satisfies Prisma.MusicSongSelect

export function specialPrescriptionEnabled() {
  return process.env.DAILY_PRESCRIPTION_SPECIAL_V2 === '1'
}

async function lockDay(tx: Prisma.TransactionClient, dateKey: string, now: Date) {
  await tx.$executeRaw`
    INSERT INTO SpecialPrescriptionDay (dateKey, songIds, updatedAt)
    VALUES (${dateKey}, JSON_ARRAY(), ${now})
    ON DUPLICATE KEY UPDATE dateKey = dateKey
  `
  return tx.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey } })
}

function decode(day: SpecialPrescriptionDay) {
  return parseSpecialPrescription(day)
}

async function validateSongs(tx: Prisma.TransactionClient, ids: string[]) {
  // Chunk query parameters without placing a product limit on configured pool size.
  for (let start = 0; start < ids.length; start += 500) {
    const chunk = ids.slice(start, start + 500)
    const valid = await tx.musicSong.count({ where: { id: { in: chunk }, title: { not: '' }, MusicAlbum: { status: 'PUBLISHED' } } })
    if (valid !== chunk.length) throw new SpecialPrescriptionError('SONG_NOT_AVAILABLE', 422)
  }
}

async function ensureEditable(tx: Prisma.TransactionClient, day: SpecialPrescriptionDay, today: string) {
  if (day.dateKey < today) throw new SpecialPrescriptionError('DAY_ENDED', 409)
  if (day.lockedAt || (day.dateKey === today && await tx.entertainmentDailyDraw.findFirst({
    where: { dateKey: day.dateKey }, select: { id: true },
  }))) throw new SpecialPrescriptionError('DAY_ALREADY_CLAIMED', 409)
}

const deactivated = {
  name: null, enabled: false, songMode: 'DEFAULT', songIds: [], feeMode: 'DEFAULT',
  minimum: null, maximum: null, lyricTitleKeys: Prisma.DbNull, revision: { increment: 1 },
}

export async function saveSpecialPrescription(input: unknown, actorId: string, expectedRevision: number, now = new Date(), previousDate?: unknown, requireLibraryTitles = false) {
  if (!specialPrescriptionEnabled()) throw new SpecialPrescriptionError('FEATURE_OFF', 503)
  const config = parseSpecialPrescription(input)
  if (requireLibraryTitles && config.lyricTitleKeys?.length && !specialPrescriptionTitleWritesEnabled()) throw new SpecialPrescriptionError('LYRIC_TITLE_WRITES_PENDING', 503)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new SpecialPrescriptionError('INVALID_REVISION')
  const source = previousDate ? validateSpecialDate(previousDate) : config.dateKey
  const today = getBeijingDateKey(now)
  if (source < today || config.dateKey < today) throw new SpecialPrescriptionError('DAY_ENDED', 409)
  return prisma.$transaction(async (tx) => {
    // Shared locks between admin mutation and claim; stable ordering when moving dates.
    const locked = new Map<string, SpecialPrescriptionDay>()
    for (const dateKey of [...new Set([source, config.dateKey])].sort()) locked.set(dateKey, await lockDay(tx, dateKey, now))
    const original = locked.get(source)!
    const destination = locked.get(config.dateKey)!
    if ((original.name ? original.revision : 0) !== expectedRevision) throw new SpecialPrescriptionError('REVISION_CONFLICT', 409)
    await ensureEditable(tx, original, today)
    if (source !== config.dateKey) {
      if (!original.name || destination.name) throw new SpecialPrescriptionError('DATE_OCCUPIED', 409)
      await ensureEditable(tx, destination, today)
      // Retain a tombstone and monotonic revision rather than reconnecting any
      // stale reservation from a moved or deleted configuration.
      await tx.specialPrescriptionDay.update({ where: { dateKey: source }, data: { ...deactivated, updatedBy: actorId } })
    }
    if (config.songMode !== 'DEFAULT' && !config.lyricTitleKeys && requireLibraryTitles) {
      const unchangedLegacy = original.name && original.lyricTitleKeys == null && original.songMode === config.songMode &&
        Array.isArray(original.songIds) && JSON.stringify(original.songIds) === JSON.stringify(config.songIds)
      if (specialPrescriptionTitleWritesEnabled() || !unchangedLegacy) throw new SpecialPrescriptionError('SELECT_LIBRARY_TITLES', 422)
    }
    await validateSongs(tx, config.songIds)
    if (config.lyricTitleKeys && (await missingSpecialLyricTitles(tx, config.lyricTitleKeys)).length) {
      throw new SpecialPrescriptionError('LYRIC_POOL_REQUIRED', 422)
    }
    return tx.specialPrescriptionDay.update({
      where: { dateKey: config.dateKey },
      data: { ...config, lyricTitleKeys: config.lyricTitleKeys ?? Prisma.DbNull, revision: { increment: 1 }, updatedBy: actorId },
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

export async function deleteSpecialPrescription(date: unknown, revision: number, now = new Date(), actorId?: string) {
  if (!specialPrescriptionEnabled()) throw new SpecialPrescriptionError('FEATURE_OFF', 503)
  const dateKey = validateSpecialDate(date)
  if (dateKey <= getBeijingDateKey(now)) throw new SpecialPrescriptionError('DAY_NOT_FUTURE', 409)
  return prisma.$transaction(async (tx) => {
    const day = await lockDay(tx, dateKey, now)
    if (!day.name || day.revision !== revision || day.lockedAt) throw new SpecialPrescriptionError('REVISION_CONFLICT', 409)
    return tx.specialPrescriptionDay.update({ where: { dateKey }, data: { ...deactivated, ...(actorId ? { updatedBy: actorId } : {}) } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

export async function resolveSpecialPrescription(tx: Prisma.TransactionClient, dateKey: string, now: Date) {
  if (!specialPrescriptionEnabled()) return null
  let day = await tx.specialPrescriptionDay.findUnique({ where: { dateKey } })
  if (!day?.lockedAt) {
    day = await lockDay(tx, dateKey, now)
    if (!day.lockedAt) {
      const ordinaryAlreadyClaimed = day.enabled && await tx.entertainmentDailyDraw.findFirst({
        where: { dateKey, specialRevision: null }, select: { id: true },
      })
      if (day.enabled && !ordinaryAlreadyClaimed) await validateSongs(tx, decode(day).songIds)
      // Protect legacy/premigration ordinary draws if this date was drafted
      // before a staged writer completed its deployment.
      day = await tx.specialPrescriptionDay.update({
        where: { dateKey },
        data: { lockedAt: now, ...(ordinaryAlreadyClaimed ? { enabled: false } : {}) },
      })
    }
  }
  if (!day.enabled || day.revision === 0) return null
  return { day, config: decode(day) }
}

type DefaultSong = { id: string; text: string; songTitle: string; albumTitle: string | null }

export async function prepareSpecialPrescription(
  userId: string,
  dateKey: string,
  resolveDefault: (tx: Prisma.TransactionClient) => Promise<DefaultSong | null>,
) {
  if (!specialPrescriptionEnabled()) return null
  const day = await prisma.specialPrescriptionDay.findUnique({ where: { dateKey } })
  if (!day?.enabled || day.revision === 0) return null
  const config = decode(day)
  const key = { userId, dateKey, revision: day.revision }

  return prisma.$transaction(async (tx) => {
    const where = { userId_dateKey_revision: key }
    const existing = await tx.specialPrescriptionReservation.findUnique({ where })
    if (existing) return existing

    const points = pickSpecialFee(config, drawDailyPrescriptionReward, randomInt)
    const source = config.songMode === 'DEFAULT'
      ? { lyric: await resolveDefault(tx), track: false }
      : config.lyricTitleKeys
        ? { lyric: await resolveLibraryTitle(tx, pickSpecialSongId(config.lyricTitleKeys, randomInt)), track: false }
        : { lyric: await resolveConfiguredSong(tx, pickSpecialSongId(config.songIds, randomInt)), track: true }
    await tx.specialPrescriptionReservation.createMany({
      data: [{
        ...key, points,
        songId: source.track ? source.lyric?.id ?? null : null,
        lyricId: source.track ? null : source.lyric?.id ?? null,
        lyricText: source.lyric?.text ?? null,
        songTitle: source.lyric?.songTitle ?? null,
        albumTitle: source.lyric?.albumTitle ?? null,
      }],
      skipDuplicates: true,
    })
    // The unique key shares only the committed reservation on retries; it
    // cannot award money, freeze a day or make old revisions eligible.
    return tx.specialPrescriptionReservation.findUniqueOrThrow({ where })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

async function resolveLibraryTitle(tx: Prisma.TransactionClient, key: string) {
  const pool = await readSpecialLyricTitle(tx, key)
  if (!pool.excerpts.length) throw new SpecialPrescriptionError('LYRIC_POOL_REQUIRED', 503)
  const picked = pool.excerpts[pool.excerpts.length === 1 ? 0 : randomInt(pool.excerpts.length)]
  return { ...picked, songTitle: pool.title }
}

type ConfiguredSongReader = Pick<Prisma.TransactionClient, 'musicSong' | 'lyricPrescription'>
type LyricChoice = (limit: number) => number

export async function getConfiguredSongCandidates(db: ConfiguredSongReader, songId: string) {
  const song = await db.musicSong.findUnique({ where: { id: songId }, select: SONG_SELECT })
  if (!song?.title.trim() || song.MusicAlbum.status !== 'PUBLISHED') throw new SpecialPrescriptionError('SONG_NOT_AVAILABLE', 503)
  // Legacy excerpts have title and album text, not a MusicSong identifier.
  // Do not treat an ambiguous title/album pair as a match for a specific version.
  const identities = await db.musicSong.findMany({
    where: { title: song.title, MusicAlbum: { name: song.MusicAlbum.name } },
    take: 2,
    select: { id: true },
  })
  const identityAmbiguous = identities.length !== 1 || identities[0].id !== song.id
  const stored = identityAmbiguous ? [] : await db.lyricPrescription.findMany({
    where: { enabled: true, songTitle: song.title, albumTitle: song.MusicAlbum.name },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { text: true },
  })
  const configured = stored.map(({ text }) => text.slice(0, 191)).filter((text) => text.trim())
  const line = song.lyrics?.split(/\r?\n/).map((value) => value.replace(/^(?:\[\d+:\d+(?:\.\d+)?\])+/, '').trim())
    .find((value) => value && !/^\[[a-z]+:/i.test(value))
  return {
    id: song.id, songTitle: song.title, albumTitle: song.MusicAlbum.name, identityAmbiguous,
    excerpts: configured.length ? configured : [(line || song.title).slice(0, 191)],
    source: configured.length ? 'CONFIGURED' as const : line ? 'TRACK_LYRIC' as const : 'TITLE' as const,
  }
}

export async function resolveConfiguredSong(db: ConfiguredSongReader, songId: string, choose: LyricChoice = randomInt) {
  const { id, songTitle, albumTitle, excerpts } = await getConfiguredSongCandidates(db, songId)
  const text = excerpts.length > 1 ? excerpts[choose(excerpts.length)] : excerpts[0]
  return { id, text, songTitle, albumTitle }
}
