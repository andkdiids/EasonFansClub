import { unstable_cache } from 'next/cache'
import { NextResponse } from 'next/server'
import { getForumHeaderTopics, getTrendingTopics } from '@/lib/topic-service'
import type { ForumDiscoveryResponse } from '@/lib/forum-discovery'

const cachedTopics = unstable_cache(() => getForumHeaderTopics(), ['forum-header-public-topics-v2'], { revalidate: 30 })
const cachedFishTopics = unstable_cache(() => getTrendingTopics(), ['forum-header-fish-topics-v1'], { revalidate: 30 })
const pending = new Map<boolean, Promise<ForumDiscoveryResponse['trendingTopics']>>()

export async function GET(request: Request) {
  const isFish = new URL(request.url).searchParams.get('view') === 'fish'
  let query = pending.get(isFish)
  if (!query) {
    query = (isFish ? cachedFishTopics() : cachedTopics()).finally(() => pending.delete(isFish))
    pending.set(isFish, query)
  }
  const trendingTopics = await query
  return NextResponse.json({ trendingTopics }, { headers: { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=15' } })
}
