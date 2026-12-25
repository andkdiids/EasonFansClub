import type { Prisma } from '@prisma/client'
import { normalizeLyricTitleKey, SpecialPrescriptionError } from '@/lib/special-prescription-policy'

type Reader = Pick<Prisma.TransactionClient, 'lyricPrescription'>
const select = { id: true, text: true, songTitle: true, albumTitle: true } satisfies Prisma.LyricPrescriptionSelect
const order = [{ createdAt: 'asc' as const }, { id: 'asc' as const }]

export async function readSpecialLyricTitle(db: Reader, rawKey: string) {
  const key = normalizeLyricTitleKey(rawKey)
  if (!key || key.length > 191) throw new SpecialPrescriptionError('INVALID_LYRIC_TITLES')
  const fragment = key.split(' ').sort((a, b) => b.length - a.length)[0]
  const matches = await db.lyricPrescription.findMany({ where: { enabled: true, songTitle: { contains: fragment } }, select, orderBy: order })
  const excerpts = matches.filter(({ songTitle }) => normalizeLyricTitleKey(songTitle) === key)
    .map((row) => ({ ...row, text: row.text.slice(0, 191) })).filter(({ text }) => Boolean(text.trim()))
  return { key, title: excerpts[0]?.songTitle.trim() ?? key, excerpts }
}

export async function missingSpecialLyricTitles(db: Reader, keys: readonly string[]) {
  const missing: string[] = []
  for (const key of keys) if (!(await readSpecialLyricTitle(db, key)).excerpts.length) missing.push(key)
  return missing
}

export async function searchSpecialLyricTitles(db: Reader, query: string, position: number) {
  const value = normalizeLyricTitleKey(query)
  const fragment = value.split(' ').sort((a, b) => b.length - a.length)[0]
  const matches = await db.lyricPrescription.findMany({
    where: { enabled: true, ...(fragment ? { songTitle: { contains: fragment } } : {}) },
    select, orderBy: order,
  })
  const groups = new Map<string, { id: string; title: string; excerptCount: number }>()
  for (const row of matches) {
    const key = normalizeLyricTitleKey(row.songTitle)
    if (!key || key.length > 191 || !key.includes(value) || !row.text.trim()) continue
    const existing = groups.get(key)
    if (existing) existing.excerptCount++
    else groups.set(key, { id: key, title: row.songTitle.trim(), excerptCount: 1 })
  }
  const titles = [...groups.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.id.localeCompare(b.id))
  return { songs: titles.slice(position, position + 24), hasMore: titles.length > position + 24 }
}
