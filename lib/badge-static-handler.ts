import { firstFrameBadgePreview, readBoundedBadgeImage } from './badge-static-preview'
import { isPublicBadgeKey } from './badge-static-url'

const CATALOG_TTL_MS = 30_000
const CATALOG_ERROR_BACKOFF_MS = 5_000
const IMAGE_TTL_MS = 300_000
const CACHE_ENTRIES = 128
const WINDOW_MS = 60_000
const REQUESTS_PER_CALLER = 180
const COLD_PER_CALLER = 36
const CONCURRENT_PER_CALLER = 12
const MAX_CALLERS = 2_048
const MAX_PENDING = 48
const MAX_ACTIVE = 5
const MAX_QUEUE_WAIT_MS = 3_000

type Services = {
  loadPublished: () => Promise<Set<string>>
  fetchPublished: (key: string) => Promise<Response>
  caller: (request: Request) => string
  now?: () => number
}
type Budget = { start: number; count: number; cold: number; running: number }
type Waiter = (allowed: boolean) => void

const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const failure = (status: number) => new Response(null, { status, headers: {
  ...noStore, ...(status === 429 || status === 503 ? { 'Retry-After': '2' } : {}),
} })

export function createStaticBadgeHandler({ loadPublished, fetchPublished, caller, now = Date.now }: Services) {
  let publication: { expires: number; keys: Set<string> } | undefined
  let loading: Promise<Set<string>> | undefined
  let retryCatalogAfter = 0
  let active = 0
  const budgets = new Map<string, Budget>()
  const images = new Map<string, { expires: number; bytes: Buffer }>()
  const pending = new Map<string, Promise<Buffer>>()
  const waiters = new Set<Waiter>()

  async function published(key: string) {
    if (publication && publication.expires > now()) return publication.keys.has(key)
    if (retryCatalogAfter > now()) return false
    if (!loading) {
      loading = Promise.resolve().then(loadPublished).then((keys) => {
        publication = { keys, expires: now() + CATALOG_TTL_MS }
        return keys
      }).catch(() => {
        publication = undefined
        retryCatalogAfter = now() + CATALOG_ERROR_BACKOFF_MS
        return new Set<string>()
      }).finally(() => { loading = undefined })
    }
    return (await loading).has(key)
  }

  function requestBudget(key: string) {
    const time = now()
    let slot = budgets.get(key)
    if (!slot) {
      if (budgets.size >= MAX_CALLERS) {
        for (const [entry, old] of budgets) {
          if (old.running === 0 && time - old.start >= WINDOW_MS) budgets.delete(entry)
        }
      }
      if (budgets.size >= MAX_CALLERS) return null
      slot = { start: time, count: 0, cold: 0, running: 0 }
      budgets.set(key, slot)
    }
    if (time - slot.start >= WINDOW_MS) {
      slot.start = time
      slot.count = 0
      slot.cold = 0
    }
    if (slot.count >= REQUESTS_PER_CALLER) return null
    slot.count += 1
    return slot
  }

  async function acquire() {
    if (active < MAX_ACTIVE) {
      active += 1
      return true
    }
    return new Promise<boolean>(resolve => {
      const timeout = setTimeout(() => done(false), MAX_QUEUE_WAIT_MS)
      const done: Waiter = allowed => {
        clearTimeout(timeout)
        waiters.delete(done)
        resolve(allowed)
      }
      waiters.add(done)
    })
  }

  async function generate(key: string) {
    if (!(await acquire())) throw new Error('BADGE_QUEUE_EXPIRED')
    try {
      // A queued request must not begin work after unpublishing.
      if (!(await published(key))) throw new Error('BADGE_NOT_PUBLISHED')
      const response = await fetchPublished(key)
      const bytes = await firstFrameBadgePreview(await readBoundedBadgeImage(response))
      images.set(key, { expires: now() + IMAGE_TTL_MS, bytes })
      if (images.size > CACHE_ENTRIES) {
        const oldest = images.keys().next().value
        if (oldest !== undefined) images.delete(oldest)
      }
      return bytes
    } finally {
      const next = waiters.values().next().value
      if (next) next(true)
      else active -= 1
    }
  }

  function asImage(bytes: Buffer) {
    return new Response(Uint8Array.from(bytes), { headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=10, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    } })
  }

  return async function GET(request: Request) {
    const params = new URL(request.url).searchParams
    const key = params.get('key')
    if (!key || !isPublicBadgeKey(key) || [...params].length !== 1) return failure(404)
    const budget = requestBudget(caller(request))
    if (!budget) return failure(429)
    if (!(await published(key))) return failure(404)
    const cached = images.get(key)
    if (cached && cached.expires > now()) return asImage(cached.bytes)
    images.delete(key)
    let task = pending.get(key)
    if (!task) {
      if (budget.running >= CONCURRENT_PER_CALLER || budget.cold >= COLD_PER_CALLER) return failure(429)
      if (pending.size >= MAX_PENDING) return failure(503)
      budget.running += 1
      budget.cold += 1
      task = generate(key).finally(() => {
        budget.running -= 1
        pending.delete(key)
      })
      pending.set(key, task)
    }
    try {
      const bytes = await task
      return await published(key) ? asImage(bytes) : failure(404)
    } catch (error) {
      return failure(error instanceof Error && error.message === 'BADGE_QUEUE_EXPIRED' ? 503 : 404)
    }
  }
}
