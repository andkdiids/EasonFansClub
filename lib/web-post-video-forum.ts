import {postVideoSourcesFromCover} from './web-post-video-references'

type CoverPost = {id: string; cover: {url: string; durationMs?: number} | null}
type Measure = {id: string; consumedByPostId: string | null; durationMs: number | null}

/** Only look up exact, already-visible covers and associate with their actual consuming posts. */
export async function withWebVideoCoverDurations<T extends CoverPost>(posts: T[], fetchMeasured: (ids: string[]) => Promise<Measure[]>) {
  const assets = posts.map(post => post.cover && postVideoSourcesFromCover(post.cover.url)?.id)
  const ids = [...new Set(assets.flatMap(id => id ? [id] : []))]
  if (ids.length === 0) return posts
  // A failed optional metadata read should not hide the feed.
  const measured = await fetchMeasured(ids).catch(() => [])
  const durations = new Map(measured.map(row => [row.id, row]))
  return posts.map((post, index) => {
    const id = assets[index]
    const video = id ? durations.get(id) : undefined
    if (!post.cover || !video || video.consumedByPostId !== post.id
      || video.durationMs === null || !Number.isSafeInteger(video.durationMs) || video.durationMs <= 0) return post
    return {...post, cover: {...post.cover, durationMs: video.durationMs}}
  })
}
