import { createDailyMutationAdmission } from './daily-mutation-admission'

export const POST_NEXT_MAX_BODY_BYTES = 8192
type Bucket = { tokens: number; last: number; active: number }
type Admission = { release: () => void } | { code: 'NEXT_POST_BUSY' | 'NEXT_POST_RATE_LIMITED'; retryAfter: number }

/** Per-process read admission, not a persistent entitlement or a database write.
 * No queue: a busy source remains on the current detail and can retry. */
export function createPostNextAdmission(options = {
  maxActive: 6, maxAccounts: 4096, maxAccountActive: 2, burst: 12, perMinute: 48,
}, clock = Date.now) {
  const gate = createDailyMutationAdmission(options.maxActive, 0, 1)
  const accounts = new Map<string, Bucket>()
  const refillPerMs = options.perMinute / 60_000
  const fullyRefilledMs = options.burst / refillPerMs

  async function acquire(userId: string, signal?: AbortSignal): Promise<Admission> {
    const globalRelease = await gate.acquire(signal)
    if (!globalRelease) return { code: 'NEXT_POST_BUSY', retryAfter: 1 }
    if (signal?.aborted) { globalRelease(); return { code: 'NEXT_POST_BUSY', retryAfter: 1 } }
    const now = clock()
    let bucket = accounts.get(userId)
    if (!bucket && accounts.size >= options.maxAccounts) {
      for (const [id, candidate] of accounts) {
        if (candidate.active === 0 && now - candidate.last >= fullyRefilledMs) accounts.delete(id)
      }
    }
    if (!bucket && accounts.size >= options.maxAccounts) {
      globalRelease()
      return { code: 'NEXT_POST_BUSY', retryAfter: 1 }
    }
    if (!bucket) {
      bucket = { tokens: options.burst, last: now, active: 0 }
      accounts.set(userId, bucket)
    }
    const entry = bucket
    entry.tokens = Math.min(options.burst, entry.tokens + Math.max(0, now - entry.last) * refillPerMs)
    entry.last = now
    if (entry.active >= options.maxAccountActive) {
      globalRelease()
      return { code: 'NEXT_POST_BUSY', retryAfter: 1 }
    }
    if (entry.tokens < 1) {
      globalRelease()
      return { code: 'NEXT_POST_RATE_LIMITED', retryAfter: Math.max(1, Math.ceil((1 - entry.tokens) / refillPerMs / 1000)) }
    }
    entry.tokens -= 1
    entry.active += 1
    let released = false
    return { release: () => {
      if (released) return
      released = true
      entry.active -= 1
      globalRelease()
    } }
  }

  return { acquire, snapshot: () => ({ ...gate.snapshot(), accounts: accounts.size }) }
}

const key = Symbol.for('ecfc.post-next-admission-v1')
const processGlobal = globalThis as typeof globalThis & { [key]?: ReturnType<typeof createPostNextAdmission> }
export const postNextAdmission = processGlobal[key] ??= createPostNextAdmission()

/** Bound bytes while reading, including chunked bodies without Content-Length. */
export async function readPostNextBody(request: Request): Promise<{ body: Record<string, unknown> } | { status: 400 | 413 }> {
  const reader = request.body?.getReader()
  if (!reader) return { status: 400 }
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > POST_NEXT_MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined)
        return { status: 413 }
      }
      chunks.push(value)
    }
    const body = JSON.parse(Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), size).toString('utf8'))
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400 }
    return { body }
  } catch {
    return { status: 400 }
  } finally {
    reader.releaseLock()
  }
}
