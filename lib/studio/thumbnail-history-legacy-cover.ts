import { isStudioThumbnailId } from './thumbnail-core'

export type StudioLegacyObjectState = 'present' | 'missing' | 'unknown'
export type StudioLegacyCoverDisposition = 'no-cover' | 'present' | 'confirmed-missing' | 'unverified'
const generatedKey = /^studio\/projects\/[A-Za-z0-9_-]{1,191}\/[A-Za-z0-9_-]{1,191}\/[a-f0-9]{24}\.webp$/

function objectKey(value: string, ownerId: string, projectId: string, bases: readonly string[]) {
  if (value.length > 2048 || !isStudioThumbnailId(ownerId) || !isStudioThumbnailId(projectId) || /[%\\?#\s]/.test(value)) return null
  for (const base of bases) {
    if (!value.startsWith(base + '/')) continue
    const key = value.slice(base.length + 1)
    if (generatedKey.test(key) && key.startsWith('studio/projects/' + ownerId + '/' + projectId + '/')) return key
  }
  return null
}

/** The adapter must supply signed, provider-authoritative existence metadata.
 * Never treat a browser/media proxy response, 403, timeout, or other unknown as missing.
 */
export function createLegacyStudioCoverInspector(
  publicBases: readonly string[],
  readObjectState: (scopedObjectKey: string) => Promise<StudioLegacyObjectState>,
) {
  if (publicBases.length < 1 || publicBases.length > 8) throw new RangeError('Missing or unbounded Studio media roots')
  const bases = publicBases.map(value => {
    const root = value.replace(/\/+$/, '')
    const url = new URL(root)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /[%\\\s]/.test(root)) {
      throw new Error('Noncanonical Studio media root')
    }
    return root
  })
  return async (row: { userId: string; id: string; thumbnailUrl: string | null; physicalCoverImage: string | null }): Promise<StudioLegacyCoverDisposition> => {
    const keys = new Set<string>()
    for (const cover of [row.thumbnailUrl, row.physicalCoverImage]) {
      if (!cover?.trim()) continue
      const key = objectKey(cover, row.userId, row.id, bases)
      if (!key) return 'unverified'
      keys.add(key)
    }
    if (!keys.size) return 'no-cover'
    for (const key of keys) {
      let state: StudioLegacyObjectState
      try { state = await readObjectState(key) } catch { return 'unverified' }
      if (state === 'present') return 'present'
      if (state !== 'missing') return 'unverified'
    }
    return 'confirmed-missing'
  }
}

