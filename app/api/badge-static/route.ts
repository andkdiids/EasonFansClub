import { isPublicBadgeKey } from '@/lib/badge-static-url'
import { firstFrameBadgePreview, readBoundedBadgeImage } from '@/lib/badge-static-preview'
import { buildPublicMediaUrl } from '@/lib/media-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CACHE_CONTROL = 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=3600'
const CACHE_ENTRIES = 128
const TTL = 86_400_000
const MAX_PENDING = 48
const MAX_ACTIVE = 5
const cache = new Map<string, { expires: number; bytes: Buffer }>()
const pending = new Map<string, Promise<Buffer>>()
const waiters: Array<() => void> = []
let active = 0

async function generate(key: string) {
  if (active >= MAX_ACTIVE) await new Promise<void>(resolve => waiters.push(resolve))
  else active += 1
  try {
    const response = await fetch(buildPublicMediaUrl(key), {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    const bytes = await firstFrameBadgePreview(await readBoundedBadgeImage(response))
    cache.set(key, { expires: Date.now() + TTL, bytes })
    if (cache.size > CACHE_ENTRIES) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    return bytes
  } finally {
    const next = waiters.shift()
    if (next) next()
    else active -= 1
  }
}

function asImage(bytes: Buffer) {
  return new Response(Uint8Array.from(bytes), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': CACHE_CONTROL, 'X-Content-Type-Options': 'nosniff' },
  })
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const key = params.get('key')
  if (!key || !isPublicBadgeKey(key) || [...params].length !== 1) return new Response(null, { status: 404 })
  const existing = cache.get(key)
  if (existing && existing.expires > Date.now()) return asImage(existing.bytes)
  cache.delete(key)
  let task = pending.get(key)
  if (!task) {
    if (pending.size >= MAX_PENDING) return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' } })
    task = generate(key).finally(() => pending.delete(key))
    pending.set(key, task)
  }
  try {
    return asImage(await task)
  } catch {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }
}
