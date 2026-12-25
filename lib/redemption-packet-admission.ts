import { AsyncResource } from 'node:async_hooks'

type BusyReason = 'packet-capacity' | 'global-capacity' | 'wait-timeout'

export class RedemptionPacketAdmissionBusyError extends Error {
  constructor(readonly reason: BusyReason) {
    super('Red packet claim admission is busy')
    this.name = 'RedemptionPacketAdmissionBusyError'
  }
}

type AdmissionOptions = {
  maxConcurrent?: number
  maxQueuedPerPacket?: number
  maxQueued?: number
  waitMs?: number
}

type WaitingClaim = {
  expiresAt: number
  start: () => void
  expire: () => void
  timer?: ReturnType<typeof setTimeout>
}

function checkedInteger(value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError('Invalid red packet claim admission limit')
  }
  return value
}

/**
 * FIFO per packet, with ready packets served in round-robin order.
 * Only use a stable packet digest as the key; never put a raw password in this queue.
 * This limits pressure in one process. Database transactions must still enforce
 * capacity, exclusivity and idempotency across processes and after restarts.
 */
export class RedemptionPacketAdmission {
  readonly #maxConcurrent: number
  readonly #maxQueuedPerPacket: number
  readonly #maxQueued: number
  readonly #waitMs: number

  readonly #active = new Set<string>()
  readonly #ready = new Set<string>()
  readonly #queues = new Map<string, Set<WaitingClaim>>()
  #queued = 0

  constructor(options: AdmissionOptions = {}) {
    this.#maxConcurrent = checkedInteger(options.maxConcurrent ?? 8, 1)
    this.#maxQueuedPerPacket = checkedInteger(options.maxQueuedPerPacket ?? 512, 0)
    this.#maxQueued = checkedInteger(options.maxQueued ?? 1024, 0)
    this.#waitMs = checkedInteger(options.waitMs ?? 30_000, 1, 2_147_483_647)
  }

  run<T>(packetDigest: string, work: () => T | PromiseLike<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.#active.add(packetDigest)
        void Promise.resolve().then(work).then(
          value => { this.#release(packetDigest); resolve(value) },
          error => { this.#release(packetDigest); reject(error) },
        )
      }

      if (!this.#active.has(packetDigest) && this.#active.size < this.#maxConcurrent && !this.#ready.size) {
        start()
        return
      }

      const existingQueue = this.#queues.get(packetDigest)
      if ((existingQueue?.size ?? 0) >= this.#maxQueuedPerPacket) {
        reject(new RedemptionPacketAdmissionBusyError('packet-capacity'))
        return
      }
      if (this.#queued >= this.#maxQueued) {
        reject(new RedemptionPacketAdmissionBusyError('global-capacity'))
        return
      }

      const queue = existingQueue ?? new Set<WaitingClaim>()
      const claim: WaitingClaim = {
        expiresAt: performance.now() + this.#waitMs,
        // Release runs in another request. Keep the queued caller's Next cookies and request store.
        start: AsyncResource.bind(start),
        expire: () => reject(new RedemptionPacketAdmissionBusyError('wait-timeout')),
      }
      queue.add(claim)
      this.#queues.set(packetDigest, queue)
      this.#queued++
      claim.timer = setTimeout(() => {
        if (this.#remove(packetDigest, claim)) claim.expire()
      }, this.#waitMs)

      if (!this.#active.has(packetDigest)) this.#ready.add(packetDigest)
      this.#drain()
    })
  }

  #remove(packetDigest: string, claim: WaitingClaim) {
    const queue = this.#queues.get(packetDigest)
    if (!queue?.delete(claim)) return false
    clearTimeout(claim.timer)
    this.#queued--
    if (!queue.size) {
      this.#queues.delete(packetDigest)
      this.#ready.delete(packetDigest)
    }
    return true
  }

  #release(packetDigest: string) {
    this.#active.delete(packetDigest)
    if (this.#queues.has(packetDigest)) this.#ready.add(packetDigest)
    this.#drain()
  }

  #drain() {
    while (this.#active.size < this.#maxConcurrent) {
      const packetDigest = this.#ready.values().next().value
      if (packetDigest === undefined) return
      this.#ready.delete(packetDigest)
      const queue = this.#queues.get(packetDigest)
      if (!queue) continue
      for (const claim of queue) {
        this.#remove(packetDigest, claim)
        // A blocked event loop can delay a timeout; never dispatch that expired job.
        if (performance.now() >= claim.expiresAt) {
          claim.expire()
          continue
        }
        claim.start()
        break
      }
    }
  }
}

// The Next.js route bundles can load this module more than once in one Node process.
const admissionKey = Symbol.for('ecfc.redemptionPacketAdmission')
const processScope = globalThis as typeof globalThis & {
  [admissionKey]?: RedemptionPacketAdmission
}

export const redemptionPacketAdmission = processScope[admissionKey] ??= new RedemptionPacketAdmission({maxConcurrent:4,waitMs:24_000})
