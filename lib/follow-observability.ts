import { performance } from 'node:perf_hooks'

const edge = [1, 2, 5, 10, 20, 40, 80, 150, 300, 600, 1000, 2500, 5000, 15000] as const
const phases = ['request','preflight','relation_admission','relation_lock_query','relation_guard','relation_transaction','notice_admission','notice_lock_query','notice_guard','notice_transaction'] as const
type Phase = (typeof phases)[number]
type Outcome = 'ok' | 'denied' | 'error' | 'notice_error'
type Retry = 'conflict' | 'deadlock' | 'timeout'
type Histogram = { count: number; sumMs: number; maxMs: number; buckets: number[] }
const empty = () => Object.fromEntries(phases.map(phase => [phase, { count: 0, sumMs: 0, maxMs: 0, buckets: new Array<number>(edge.length + 1).fill(0) }])) as Record<Phase, Histogram>
let histograms = empty()
let counters: Record<Outcome, number> = { ok: 0, denied: 0, error: 0, notice_error: 0 }
let retries: Record<Retry, number> = { conflict: 0, deadlock: 0, timeout: 0 }
let timer: ReturnType<typeof setInterval> | undefined

export function readAndResetFollowMetrics() {
  const snapshot = { event: 'follow.metrics', windowEndedAt: new Date().toISOString(), bucketUpperBoundsMs: edge, histograms, outcomes: counters, retries }
  histograms = empty()
  counters = { ok: 0, denied: 0, error: 0, notice_error: 0 }
  retries = { conflict: 0, deadlock: 0, timeout: 0 }
  return snapshot
}

function observe(phase: Phase, start: number) {
  const ms = Math.max(0, performance.now() - start)
  const h = histograms[phase]
  h.count++
  h.sumMs += ms
  h.maxMs = Math.max(h.maxMs, ms)
  const bucket = edge.findIndex(bound => ms <= bound)
  h.buckets[bucket === -1 ? edge.length : bucket]++
}

export function startFollowMeasurement() {
  if (process.env.FOLLOW_OBSERVABILITY !== '1') return
  if (!timer) {
    timer = setInterval(() => {
      const metrics = readAndResetFollowMetrics()
      if (metrics.histograms.request.count > 0 || metrics.histograms.relation_transaction.count > 0 || metrics.histograms.notice_transaction.count > 0) {
        console.info('[follow.metrics]', JSON.stringify(metrics))
      }
    }, 60_000)
    timer.unref()
  }
  const started = performance.now()
  let preflightRecorded = false
  return {
    start: () => performance.now(),
    observe,
    preflight() {
      if (!preflightRecorded) observe('preflight', started)
      preflightRecorded = true
    },
    finish(outcome: 'ok' | 'denied' | 'error') {
      this.preflight()
      counters[outcome]++
      observe('request', started)
    },
    noticeError: () => { counters.notice_error++ },
    retry: (reason: Retry) => { retries[reason]++ },
  }
}

type Measurement = ReturnType<typeof startFollowMeasurement>
type Transaction = 'relation' | 'notice'

/** Admission includes Prisma scheduling/pool acquisition; lock-query elapsed includes DB round trips. */
export function followTransaction<T>(
  metric: Measurement, kind: Transaction, execute: (entered: () => void, locked: (started: number) => void) => Promise<T>,
) {
  if (!metric) return execute(noop, noop)
  const started = metric.start()
  return execute(
    () => metric.observe(kind === 'relation' ? 'relation_admission' : 'notice_admission', started),
    lockStart => metric.observe(kind === 'relation' ? 'relation_lock_query' : 'notice_lock_query', lockStart),
  ).finally(() => metric.observe(kind === 'relation' ? 'relation_transaction' : 'notice_transaction', started))
}

function noop() {}
