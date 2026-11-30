export type ProfileMusicCard = {
  id: string
  concertId: string
  title: string
  concertDate: string
  city: string | null
  venue: string | null
  mood: string | null
  coverUrl: string | null
  tourName: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function photoUrl(value: unknown): string | null {
  if (typeof value === 'string') return value || null
  const row = asRecord(value)
  return asString(row?.imageUrl) || asString(row?.url) || asString(row?.coverUrl)
}

/**
 * The profile workload card consumes the flat `/api/music/live/users/[uid]`
 * contract. Normalize at the boundary: a single malformed historical row must
 * be skipped instead of throwing during render and taking down the profile.
 */
export function normalizeProfileMusicRecords(value: unknown): ProfileMusicCard[] {
  if (!Array.isArray(value)) return []
  const cards: ProfileMusicCard[] = []
  for (const raw of value) {
    const row = asRecord(raw)
    if (!row) continue
    const concertId = asString(row.concertId)
    if (!concertId) continue
    const photos = Array.isArray(row.photos) ? row.photos.map(photoUrl).filter((url): url is string => Boolean(url)) : []
    const tour = asRecord(row.tour)
    cards.push({
      id: concertId,
      concertId,
      title: asString(row.title) || asString(row.city) || '现场记录',
      concertDate: asString(row.concertDate) || '',
      city: asString(row.city),
      venue: asString(row.venue),
      mood: asString(row.mood),
      coverUrl: photos[0] || null,
      tourName: asString(tour?.name) || asString(tour?.title),
    })
  }
  return cards
}
