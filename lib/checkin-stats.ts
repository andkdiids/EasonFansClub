import { getShanghaiDateKey } from '@/lib/checkin'
import { safeDb } from '@/lib/db-timeout'
import { prisma } from '@/lib/prisma'

export type CheckInMoodStat = {
  mood: string | null
  _count: { mood: number }
}

export type CheckInPublicStats = {
  todayCount: number
  moodStats: CheckInMoodStat[]
}

type CheckInStatsDb = Pick<typeof prisma, 'checkIn'>

type CacheEntry<T> = {
  expiresAt: number
  pending: boolean
  started: boolean
  invalidated: boolean
  promise: Promise<T>
  cacheHits: number
  singleflightJoins: number
  cacheHitLogged: boolean
  singleflightJoinLogged: boolean
}

const configuredCheckInStatsCacheTtlMs = Number(process.env.CHECKIN_STATS_CACHE_TTL_MS || 45000)
const checkInStatsCacheTtlMs = Number.isFinite(configuredCheckInStatsCacheTtlMs) && configuredCheckInStatsCacheTtlMs > 0
  ? configuredCheckInStatsCacheTtlMs
  : 45000
const checkInCountCache = new Map<string, CacheEntry<number>>()
const checkInStatsCache = new Map<string, CacheEntry<CheckInPublicStats>>()

function logCacheEvent(event: 'cache_hit' | 'cache_miss' | 'singleflight_join' | 'db_refresh', key: string, extra: Record<string, unknown> = {}) {
  console.info('[checkin.stats_cache]', { event, key, ...extra })
}

function cached<T>(cache: Map<string, CacheEntry<T>>, key: string, loader: () => Promise<T>) {
  const now = Date.now()
  const existing = cache.get(key)
  // A refresh already queued behind an invalidated read will start after
  // every invalidation that arrives before its loader begins.
  if (existing?.pending && (!existing.started || !existing.invalidated)) {
    existing.singleflightJoins += 1
    if (!existing.singleflightJoinLogged) {
      existing.singleflightJoinLogged = true
      logCacheEvent('singleflight_join', key)
    }
    return existing.promise
  }
  if (existing && !existing.pending && !existing.invalidated && existing.expiresAt > now) {
    existing.cacheHits += 1
    if (!existing.cacheHitLogged) {
      existing.cacheHitLogged = true
      logCacheEvent('cache_hit', key)
    }
    return existing.promise
  }

  logCacheEvent('cache_miss', key)

  // A commit cannot cancel a database read. Queue just one replacement
  // behind the current read instead of deleting its singleflight entry.
  const predecessor = existing?.pending ? existing.promise : undefined
  const entry = {
    expiresAt: now + checkInStatsCacheTtlMs,
    pending: true,
    started: false,
    invalidated: false,
    cacheHits: 0,
    singleflightJoins: 0,
    cacheHitLogged: false,
    singleflightJoinLogged: false,
  } as CacheEntry<T>
  const promise = Promise.resolve(predecessor)
    .catch(() => undefined)
    .then(() => {
      entry.started = true
      return loader()
    })
    .then((value) => {
      const current = cache.get(key)
      if (current?.promise === promise) {
        current.pending = false
        current.expiresAt = current.invalidated ? 0 : Date.now() + checkInStatsCacheTtlMs
        logCacheEvent('db_refresh', key, {
          cacheHits: current.cacheHits,
          singleflightJoins: current.singleflightJoins,
          ttlMs: checkInStatsCacheTtlMs,
        })
      }
      return value
    })
    .catch((error) => {
      if (cache.get(key)?.promise === promise) cache.delete(key)
      throw error
    })
  entry.promise = promise
  cache.set(key, entry)
  return promise
}

export function getTodayCheckInCount(
  dateKey = getShanghaiDateKey(),
  db: CheckInStatsDb = prisma,
) {
  return cached(checkInCountCache, `checkin:count:${dateKey}`, () => safeDb(
    'CheckIn.count checkinStats.todayCount',
    db.checkIn.count({ where: { checkinDateKey: dateKey } }),
    0,
  ))
}

export function getCheckInPublicStats(
  dateKey = getShanghaiDateKey(),
  db: CheckInStatsDb = prisma,
) {
  return cached(checkInStatsCache, `checkin:stats:${dateKey}`, async () => {
    const [todayCount, moodStats] = await Promise.all([
      getTodayCheckInCount(dateKey, db),
      safeDb(
        'CheckIn.groupBy checkinStats.moodStats',
        db.checkIn.groupBy({
          by: ['mood'],
          where: { checkinDateKey: dateKey, mood: { not: null } },
          _count: { mood: true },
        }),
        [],
      ),
    ])
    return { todayCount, moodStats }
  })
}

function invalidate<T>(cache: Map<string, CacheEntry<T>>, key: string) {
  const entry = cache.get(key)
  if (!entry) return
  if (entry.pending) {
    // A queued-but-not-started read already covers this commit. A started
    // read may reflect the pre-commit snapshot and requires one fresh read.
    if (entry.started) entry.invalidated = true
    return
  }
  cache.delete(key)
}

export function invalidateCheckInStatsCache(dateKey?: string) {
  if (dateKey) {
    invalidate(checkInCountCache, `checkin:count:${dateKey}`)
    invalidate(checkInStatsCache, `checkin:stats:${dateKey}`)
    return
  }
  for (const key of checkInCountCache.keys()) invalidate(checkInCountCache, key)
  for (const key of checkInStatsCache.keys()) invalidate(checkInStatsCache, key)
}

export function resetCheckInStatsCacheForTests() {
  checkInCountCache.clear()
  checkInStatsCache.clear()
}
