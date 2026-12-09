/** Coalesce only queued reads; every flush starts a new authoritative DB query. */
export function createStudioReadWave<T>(
  read: (ids: string[]) => Promise<T[]>,
  idOf: (row: T) => string,
  holdMs = 8,
) {
  type Waiter = { resolve: (row: T | null) => void; reject: (error: unknown) => void }
  let pending = new Map<string, Waiter[]>()
  let count = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  async function flush() {
    if (timer) clearTimeout(timer)
    timer = undefined
    const batch = pending
    pending = new Map()
    count = 0
    try {
      const indexed = new Map((await read([...batch.keys()])).map((row) => [idOf(row), row]))
      for (const [id, waiters] of batch) for (const waiter of waiters) waiter.resolve(indexed.get(id) ?? null)
    } catch (error) {
      for (const waiters of batch.values()) for (const waiter of waiters) waiter.reject(error)
    }
  }
  return (id: string) => new Promise<T | null>((resolve, reject) => {
    const waiters = pending.get(id) ?? []
    waiters.push({ resolve, reject })
    pending.set(id, waiters)
    if (++count >= 128 || pending.size >= 32) void flush()
    else if (!timer) timer = setTimeout(flush, holdMs)
  })
}