export function formatWebPostVideoDuration(durationMs: number | null | undefined) {
  if (typeof durationMs !== 'number' || !Number.isSafeInteger(durationMs) || durationMs <= 0) return null
  const seconds = Math.ceil(durationMs / 1000)
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
}

const assetPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

export function parseRequestedWebPostVideoIds(raw: unknown): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 3 || new Set(raw).size !== raw.length
    || !raw.every(value => typeof value === 'string' && assetPattern.test(value))) {
    throw new Error('invalid_web_post_video_ids')
  }
  return raw
}

export function postVideoSourcesFromCover(url: string) {
  const prefix = '/api/media/post-video/'
  if (!url.startsWith(prefix) || !url.endsWith('/cover')) return null
  const id = url.slice(prefix.length, -'/cover'.length)
  if (!assetPattern.test(id)) return null
  return { id, poster: url, source: prefix + id + '/video' }
}

const RENDITION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function webVideoRenditionMime(assetId: string, key: string | null | undefined, kind: 'video' | 'cover') {
  if (!key || !RENDITION_ID.test(assetId)) return null
  const prefix = 'web-post-video/ready/' + assetId + '/'
  if (!key.startsWith(prefix)) return null
  const [attempt, name, extra] = key.slice(prefix.length).split('/')
  if (!RENDITION_ID.test(attempt) || extra !== undefined) return null
  if (kind === 'video') return name === 'video.mp4' ? 'video/mp4' : null
  if (name === 'cover.jpg') return 'image/jpeg'
  if (name === 'cover.webp') return 'image/webp'
  return null
}
