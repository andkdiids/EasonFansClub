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
