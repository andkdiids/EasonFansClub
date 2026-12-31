import { firstFrameBadgePreview, readBoundedBadgeImage } from './badge-static-preview'
import { isPublicBadgeKey } from './badge-static-url'

const CATALOG_TTL_MS = 30_000
const CATALOG_ERROR_BACKOFF_MS = 5_000
const IMAGE_TTL_MS = 300_000
const VERSIONED_IMAGE_TTL_MS = 30 * 60_000
const CACHE_ENTRIES = 128
const CACHE_BYTES = 4 * 1024 * 1024

// The official upload writers allocate fresh UUID keys; generated posters
// allocate both an asset UUID and a lease UUID. Unknown legacy keys stay short-lived.
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const versionedKey = new RegExp(`^badges/(?:[a-zA-Z0-9_-]{1,96}/${uuid}\\.(?:apng|png|webp|gif|jpg|jpeg)|motion-posters/${uuid}/${uuid}\\.webp)$`, 'i')
const WINDOW_MS = 60_000
const REQUESTS_PER_CALLER = 180
const COLD_PER_CALLER = 36
const CONCURRENT_PER_CALLER = 12
const MAX_CALLERS = 2_048
const MAX_PENDING = 48
const MAX_ACTIVE = 5
const MAX_QUEUE_WAIT_MS = 3_000

type Services = {
  loadPublished: () => Promise<Map<string, string>>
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
  let publication: { expires: number; keys: Map<string, string> } | undefined
  let loading: Promise<Map<string, string>> | undefined
  let retryCatalogAfter = 0
  let active = 0
  const budgets = new Map<string, Budget>()
  const images = new Map<string, { expires: number; bytes: Buffer; revision: string }>()
  let imageBytes = 0
  const pending = new Map<string, { revision: string; task: Promise<Buffer> }>()
  const waiters = new Set<Waiter>()

  function removeImage(key: string) {
    const old = images.get(key)
    if (old) imageBytes -= old.bytes.length
    images.delete(key)
  }

  function storeImage(key: string, revision: string, bytes: Buffer) {
    removeImage(key)
    if (bytes.length > CACHE_BYTES) return
    images.set(key, { expires: now() + (versionedKey.test(key) ? VERSIONED_IMAGE_TTL_MS : IMAGE_TTL_MS), bytes, revision })
    imageBytes += bytes.length
    while (images.size > CACHE_ENTRIES || imageBytes > CACHE_BYTES) {
      const oldest = images.keys().next().value
      if (oldest === undefined) break
      removeImage(oldest)
    }
  }

  async function published(key: string) {
    if (publication && publication.expires > now()) return publication.keys.get(key)
    if (retryCatalogAfter > now()) return undefined
    if (!loading) {
      loading = Promise.resolve().then(loadPublished).then((keys) => {
        // An image may live longer than a catalog generation, never longer than
        // its publication/revision grant. Fail closed on a catalog outage.
        for (const [entry, image] of images) {
          if (keys.get(entry) !== image.revision || image.expires <= now()) removeImage(entry)
        }
        publication = { keys, expires: now() + CATALOG_TTL_MS }
        return keys
      }).catch(() => {
        publication = undefined
        images.clear()
        imageBytes = 0
        retryCatalogAfter = now() + CATALOG_ERROR_BACKOFF_MS
        return new Map<string, string>()
      }).finally(() => { loading = undefined })
    }
    return (await loading).get(key)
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

  async function generate(key: string, revision: string) {
    if (!(await acquire())) throw new Error('BADGE_QUEUE_EXPIRED')
    try {
      // A queued request must not begin work after unpublishing.
      if (await published(key) !== revision) throw new Error('BADGE_NOT_PUBLISHED')
      const response = await fetchPublished(key)
      const bytes = await firstFrameBadgePreview(await readBoundedBadgeImage(response))
      if (await published(key) !== revision) throw new Error('BADGE_NOT_PUBLISHED')
      storeImage(key, revision, bytes)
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
    const revision = await published(key)
    if (revision === undefined) return failure(404)
    const cached = images.get(key)
    if (cached && cached.revision === revision && cached.expires > now()) {
      // Touch without extending expiry: frequently used badges survive capacity eviction.
      images.delete(key)
      images.set(key, cached)
      return asImage(cached.bytes)
    }
    removeImage(key)
    let entry = pending.get(key)
    // Do not join an older generation; keep the existing global queue bound.
    if (entry && entry.revision !== revision) return failure(503)
    if (!entry) {
      if (budget.running >= CONCURRENT_PER_CALLER || budget.cold >= COLD_PER_CALLER) return failure(429)
      if (pending.size >= MAX_PENDING) return failure(503)
      budget.running += 1
      budget.cold += 1
      const task = generate(key, revision).finally(() => {
        budget.running -= 1
        pending.delete(key)
      })
      entry = { revision, task }
      pending.set(key, entry)
    }
    try {
      const bytes = await entry.task
      return await published(key) === revision ? asImage(bytes) : failure(404)
    } catch (error) {
      return failure(error instanceof Error && error.message === 'BADGE_QUEUE_EXPIRED' ? 503 : 404)
    }
  }
}
