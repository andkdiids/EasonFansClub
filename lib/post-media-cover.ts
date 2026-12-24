import { publicImageUrl } from './images'
import { publicImageVariantUrl } from './image-variants'
import { livePhotoAssetIdForRecord, livePhotoIdFromMediaUrl, type PostMediaRecordShape } from './post-media-core'

const videoFile = /\.(?:mp4|mov|m4v|webm|avi|mkv|mpeg|m3u8)(?:[?#]|$)/i
const dynamicEndpoint = /\/api\/media\/(?:live-photo|post-video)\/[^/?#]+\/video(?:[/?#]|$)/i
const webVideoPath = /^\/api\/media\/post-video\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/cover$/
const official = new Set(['https://ecfc.fans', 'https://www.ecfc.fans'])

/** Stored cover fields, never video bytes or local-device temporary URLs. */
export function isStaticPostCoverUrl(raw: string | null | undefined): raw is string {
  if (!raw || videoFile.test(raw) || dynamicEndpoint.test(raw) || /^(?:blob|file|content|data):/i.test(raw)) return false
  try {
    const url = new URL(raw, 'https://ecfc.fans')
    return (raw.startsWith('/') && !raw.startsWith('//') || /^https?:\/\//i.test(raw)) && !url.username && !url.password
      && !videoFile.test(url.pathname) && !dynamicEndpoint.test(url.pathname)
      && !['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(url.hostname)
  } catch { return false }
}

function webVideoCover(raw: string): string | null {
  try {
    const url = new URL(raw, 'https://ecfc.fans')
    const match = official.has(url.origin) ? webVideoPath.exec(url.pathname) : null
    return match ? url.pathname : null
  } catch { return null }
}

/** Preserve the author-selected/worker-produced protected static cover. For
 * Live Photo the original static main image always precedes its thumbnail.
 * Existing authorization is enforced at the guarded endpoint and the document
 * account scope is added by AccountMediaImage, never by an unscoped CDN URL. */
export function resolvePostMediaCover(row: PostMediaRecordShape, variant: 'thumb-sm' | 'thumb-md' | 'card' = 'card') {
  const candidates: string[] = []
  const add = (raw: string | null | undefined, useVariant: boolean) => {
    if (!isStaticPostCoverUrl(raw)) return
    const original = publicImageUrl(raw)
    const resolved = useVariant ? publicImageVariantUrl(raw, variant) : original
    for (const url of [resolved, original]) {
      if (isStaticPostCoverUrl(url) && !candidates.includes(url)) candidates.push(url)
    }
  }
  const webCover = webVideoCover(row.url)
  const mediaType: 'IMAGE' | 'VIDEO' | 'LIVE_PHOTO' = row.type === 'LIVE_PHOTO' ? 'LIVE_PHOTO' : webCover || row.type === 'VIDEO' || videoFile.test(row.url) || dynamicEndpoint.test(row.url) ? 'VIDEO' : 'IMAGE'
  if (mediaType === 'LIVE_PHOTO') {
    const id = livePhotoAssetIdForRecord(row)
    const sameAsset = (url: string | null | undefined) => {
      const referenced = livePhotoIdFromMediaUrl(url)
      return !referenced || referenced === id
    }
    if (sameAsset(row.url)) add(row.url, false)
    if (id && /^[a-zA-Z0-9_-]{8,64}$/.test(id)) add('/api/media/live-photo/' + id + '/cover', false)
    if (sameAsset(row.thumbnail)) add(row.thumbnail, true)
  } else if (webCover) {
    // The video worker resolves custom versus generated cover once, on the asset.
    // Never fall back to another protected asset or the raw video.
    add(webCover, false)
  } else if (mediaType === 'VIDEO') {
    add(row.thumbnail, true)
    if (/\.(?:jpe?g|png|webp|gif|avif|bmp|heic)(?:[?#]|$)/i.test(row.url)) add(row.url, false)
  } else {
    add(row.thumbnail, true)
    add(row.url, true)
  }
  return { mediaType, coverUrl: candidates[0] || '', coverCandidates: candidates }
}
