import { PUBLIC_COS_HOST, isPublicMediaProxyUrl } from '@/lib/media-url'
import { publicImageUrl, storedImageUrl } from '@/lib/images'

const MAX_STUDIO_PHYSICAL_COVER_URL_LENGTH = 2048

function isStoredCosUrl(value: string) {
  try {
    const hostname = new URL(value).hostname.toLowerCase()
    return hostname === 'ecfc-1306412725.cos.ap-guangzhou.myqcloud.com' || /\.cos\.[^.]+\.myqcloud\.com$/i.test(hostname)
  } catch {
    return false
  }
}

/**
 * Validate a previously uploaded media URL without allowing arbitrary remote
 * images to become public project metadata. `undefined` means the caller did
 * not request a metadata change; `null` explicitly clears the cover.
 */
export function parseStudioPhysicalCover(value: unknown): { valid: true; value?: string | null } | { valid: false } {
  if (value === undefined) return { valid: true }
  if (value === null || value === '') return { valid: true, value: null }
  if (typeof value !== 'string') return { valid: false }
  const candidate = value.trim()
  if (!candidate || candidate.length > MAX_STUDIO_PHYSICAL_COVER_URL_LENGTH || candidate.startsWith('data:') || candidate.startsWith('blob:')) return { valid: false }
  const stored = storedImageUrl(candidate)
  if (!stored || !(isPublicMediaProxyUrl(candidate) || isStoredCosUrl(stored))) return { valid: false }
  return { valid: true, value: stored }
}

export function publicStudioPhysicalCover(value?: string | null) {
  return publicImageUrl(value)
}


/** The newly enabled native write path accepts only URLs under the server's
 * uploader-generated, owner-specific physical cover key. Do not sign/read
 * an untrusted origin, encoded traversal segment or arbitrary COS object. */
export function ownedStudioPhysicalCoverKey(value: string, ownerId: string): string | null {
  try {
    if (!/^[A-Za-z0-9_-]{1,191}$/.test(ownerId)) return null
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== PUBLIC_COS_HOST || url.port || url.username || url.password || url.search || url.hash) return null
    const parts = url.pathname.split('/')
    if (parts.length !== 5 || parts[0] !== '' || parts[1] !== 'studio' || parts[2] !== 'physical-covers' || parts[3] !== ownerId || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.webp$/.test(parts[4])) return null
    return parts.slice(1).join('/')
  } catch { return null }
}
