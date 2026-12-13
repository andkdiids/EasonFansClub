import { postVideoSourcesFromCover } from './web-post-video-references'

export function parseRemovedVideoMediaIds(raw: unknown): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 3 || new Set(raw).size !== raw.length
    || !raw.every(value => typeof value === 'string' && /^[a-z0-9-]{8,80}$/i.test(value))) throw new Error('invalid_video_edit_media')
  return raw
}

export function planWebPostVideoEdit(rows: readonly {id: string; url: string}[],
  removing: readonly string[], attaching: readonly string[]) {
  const videos = rows.flatMap(row => {
    const asset = postVideoSourcesFromCover(row.url)
    return asset ? [{mediaId: row.id, assetId: asset.id}] : []
  })
  const retained = videos.filter(row => !removing.includes(row.mediaId))
  if (videos.some(row => removing.includes(row.mediaId) && attaching.includes(row.assetId))) throw new Error('invalid_video_edit_media')
  const retainIds = new Set(retained.map(row => row.assetId))
  return {
    retained: retainIds.size,
    videoRows: videos.map(row => row.mediaId),
    retainedRows: retained.map(row => row.mediaId),
    removedRows: videos.filter(row => removing.includes(row.mediaId)).map(row => row.mediaId),
    additions: attaching.filter(id => !retainIds.has(id)),
  }
}
