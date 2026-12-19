import { randomInt } from 'node:crypto'
import { Prisma, type SpecialPrescriptionDay } from '@prisma/client'
import { getBeijingDateKey } from '@/lib/beijing-time'
import { prisma } from '@/lib/prisma'
import { drawDailyPrescriptionReward } from '@/lib/entertainment-rewards'
import { parseSpecialPrescription, pickSpecialFee, pickSpecialSongId, SpecialPrescriptionError, validateSpecialDate } from '@/lib/special-prescription-policy'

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

export async function saveSpecialPrescription(input: unknown, actorId: string, expectedRevision: number, now = new Date()) {
  if (!specialPrescriptionEnabled()) throw new SpecialPrescriptionError('FEATURE_OFF', 503)
  const config = parseSpecialPrescription(input)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new SpecialPrescriptionError('INVALID_REVISION')
  return prisma.$transaction(async (tx) => {
    if (config.dateKey < getBeijingDateKey(now)) throw new SpecialPrescriptionError('DAY_ENDED', 409)
    const day = await lockDay(tx, config.dateKey, now)
    if (day.revision !== expectedRevision) throw new SpecialPrescriptionError('REVISION_CONFLICT', 409)
    // Also catches draws that predate this feature or were committed while dark.
    if (day.lockedAt || (config.dateKey === getBeijingDateKey(now) && await tx.entertainmentDailyDraw.findFirst({
      where: { dateKey: config.dateKey }, select: { id: true },
    }))) throw new SpecialPrescriptionError('DAY_ALREADY_CLAIMED', 409)
    await validateSongs(tx, config.songIds)
    return tx.specialPrescriptionDay.update({
      where: { dateKey: config.dateKey },
      data: { ...config, revision: { increment: 1 }, updatedBy: actorId },
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

export async function deleteSpecialPrescription(date: unknown, revision: number, now = new Date()) {
  if (!specialPrescriptionEnabled()) throw new SpecialPrescriptionError('FEATURE_OFF', 503)
  const dateKey = validateSpecialDate(date)
  if (dateKey <= getBeijingDateKey(now)) throw new SpecialPrescriptionError('DAY_NOT_FUTURE', 409)
  return prisma.$transaction(async (tx) => {
    const day = await lockDay(tx, dateKey, now)
    if (day.revision === 0 || day.revision !== revision || day.lockedAt) throw new SpecialPrescriptionError('REVISION_CONFLICT', 409)
    return tx.specialPrescriptionDay.delete({ where: { dateKey } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

export async function resolveSpecialPrescription(tx: Prisma.TransactionClient, dateKey: string, now: Date) {
  if (!specialPrescriptionEnabled()) return null
  let day = await tx.specialPrescriptionDay.findUnique({ where: { dateKey } })
  if (!day?.lockedAt) {
    day = await lockDay(tx, dateKey, now)
    if (!day.lockedAt) {
      if (day.enabled) await validateSongs(tx, decode(day).songIds)
      const ordinaryAlreadyClaimed = day.enabled && await tx.entertainmentDailyDraw.findFirst({
        where: { dateKey, specialRevision: null }, select: { id: true },
      })
      // Protect legacy/premigration ordinary draws if this date was drafted
      // before a staged writer completed its deployment.
      day = await tx.specialPrescriptionDay.update({
        where: { dateKey },
        data: { lockedAt: now, ...(ordinaryAlreadyClaimed ? { enabled: false } : {}) },
      })
    }
  }
  if (!day.enabled || day.revision === 0) return null
  const config = decode(day)
  const points = pickSpecialFee(config, drawDailyPrescriptionReward, randomInt)
  if (config.songMode === 'DEFAULT') return { day, config, points, song: null }
  const songId = pickSpecialSongId(config.songIds, randomInt)
  const song = await tx.musicSong.findUnique({ where: { id: songId }, select: SONG_SELECT })
  if (!song?.title.trim() || song.MusicAlbum.status !== 'PUBLISHED') throw new SpecialPrescriptionError('SONG_NOT_AVAILABLE', 503)
  const lyric = await tx.lyricPrescription.findFirst({
    where: { enabled: true, songTitle: song.title, albumTitle: song.MusicAlbum.name },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { text: true },
  })
  const line = song.lyrics?.split(/\r?\n/).map((value) => value.replace(/^(?:\[\d+:\d+(?:\.\d+)?\])+/, '').trim())
    .find((value) => value && !/^\[[a-z]+:/i.test(value))
  return { day, config, points, song: { id: song.id, text: (lyric?.text || line || song.title).slice(0, 191), songTitle: song.title, albumTitle: song.MusicAlbum.name } }
}
