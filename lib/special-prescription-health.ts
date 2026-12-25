import { Prisma } from '@prisma/client'
import { missingSpecialLyricTitles } from '@/lib/special-prescription-lyric-library'
import { getBeijingDateKey, shiftBeijingDateKey } from '@/lib/beijing-time'
import { prisma } from '@/lib/prisma'
import { specialPrescriptionEnabled } from '@/lib/special-prescription'
import { parseSpecialPrescription } from '@/lib/special-prescription-policy'

async function invalidSongIds(db: Prisma.TransactionClient, songIds: readonly string[]) {
  const invalid: string[] = []
  for (let offset = 0; offset < songIds.length; offset += 500) {
    const chunk = songIds.slice(offset, offset + 500)
    const rows = await db.musicSong.findMany({
      where: { id: { in: chunk }, MusicAlbum: { status: 'PUBLISHED' } },
      select: { id: true, title: true },
    })
    const active = new Set(rows.filter((row) => row.title.trim()).map((row) => row.id))
    invalid.push(...chunk.filter((id) => !active.has(id)))
  }
  return invalid
}

/** Notify authorised staff about today's and tomorrow's missing configured assets.
 * No schedule, reservation, or award is changed by this preflight.
 */
export async function notifySpecialPrescriptionUnavailableSongs(now = new Date()) {
  const result = { scanned: 0, invalidDays: 0, notified: 0 }
  if (!specialPrescriptionEnabled()) return result
  const today = getBeijingDateKey(now)
  const days = await prisma.specialPrescriptionDay.findMany({
    where: { dateKey: { in: [today, shiftBeijingDateKey(today, 1)] }, enabled: true,
      revision: { gt: 0 }, songMode: { in: ['SINGLE', 'POOL'] } },
  })
  result.scanned = days.length
  for (const day of days) {
    const config = parseSpecialPrescription(day)
    const findMissing = config.lyricTitleKeys ? missingSpecialLyricTitles : invalidSongIds
    const missing = await findMissing(prisma, config.lyricTitleKeys ?? config.songIds)
    if (!missing.length) continue
    const alerted = await prisma.$transaction(async (tx) => {
      const candidates = await tx.$queryRaw<Array<{ revision: number; enabled: boolean }>>`
        SELECT revision, enabled FROM SpecialPrescriptionDay WHERE dateKey = ${day.dateKey} FOR SHARE
      `
      const current = candidates[0]
      if (!current?.enabled || current.revision !== day.revision) return null
      const invalid = await findMissing(tx, missing)
      if (!invalid.length) return null
      const recipients = await tx.user.findMany({
        where: { status: 'ACTIVE', OR: [{ role: 'SUPER_ADMIN' },
          { role: 'ADMIN', AdminPermission: { some: { permissionKey: 'entertainment_manage', enabled: true } } }] },
        select: { id: true }, orderBy: { id: 'asc' },
      })
      if (!recipients.length) return 0
      const notice = await tx.notification.createMany({
        skipDuplicates: true,
        data: recipients.map(({ id }) => ({
          recipientId: id, key: 'special-prescription-assets:' + day.dateKey + ':' + day.revision,
          type: 'SYSTEM', title: '特别处方歌曲不可用',
          content: day.dateKey + ' 的特别处方有 ' + invalid.length + ' 首已配置歌曲不可用，请在管理后台检查。',
          link: '/admin/entertainment/lyrics#special-prescriptions',
        })),
      })
      return notice.count
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    if (alerted !== null) {
      result.invalidDays++
      result.notified += alerted
    }
  }
  return result
}
