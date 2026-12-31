import { isPublicBadgeKey } from './badge-static-url'
import { readWebAccountMediaReadView, stripWebAccountMediaReadView } from './web-account-media-view'

const MAX_PENDING = 32
const MAX_ACTIVE = 4
const MAX_BYTES = 256 * 1024
const MAX_ATTEMPTS = 2

type Job = {
  source: string
  listeners: Set<(image: Blob | null) => void>
  controller: AbortController
  attempt: number
  timer?: ReturnType<typeof setTimeout>
  ready: boolean
}

const jobs = new Map<string, Job>()
let running = 0
const retired = () => document.documentElement.dataset.ecfcAccountRetired === '1'

function validSource(source: string) {
  if (!source.startsWith('/api/badge-static?') || source.includes('#')) return false
  const view = readWebAccountMediaReadView(source)
  if (view.present && !view.view && !view.legacyView) return false
  const params = new URLSearchParams(stripWebAccountMediaReadView(source).split('?')[1])
  return [...params].length === 1 && isPublicBadgeKey(params.get('key') ?? '')
}

/** No persistent cache; share only in-flight recovery of the exact pinned URL. */
function finish(job: Job, image: Blob | null) {
  if (jobs.get(job.source) !== job) return
  jobs.delete(job.source)
  if (job.timer) clearTimeout(job.timer)
  for (const listener of job.listeners) listener(retired() ? null : image)
  job.listeners.clear()
}

function schedule(job: Job, delay: number) {
  job.timer = setTimeout(() => {
    job.timer = undefined
    job.ready = true
    drain()
  }, delay)
}

export function badgeRecoveryDelay(status: number) {
  // The server's cold-request allowance is replenished per 60-second window.
  if (status === 429) return 65_000
  if (status === 503 || status === 0) return 3_000
  return null
}

async function readPreview(response: Response) {
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'image/webp' || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    void response.body?.cancel().catch(() => {})
    return null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BYTES) return null
      chunks.push(Uint8Array.from(value))
    }
    return size ? new Blob(chunks, { type: 'image/webp' }) : null
  } finally {
    void reader.cancel().catch(() => {})
  }
}

async function run(job: Job) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  job.controller.signal.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, 8_000)
  let delay: number | null = null
  try {
    const response = await fetch(job.source, {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: controller.signal,
    })
    if (response.ok) {
      const image = await readPreview(response)
      finish(job, image)
      return
    }
    void response.body?.cancel().catch(() => {})
    delay = badgeRecoveryDelay(response.status)
  } catch {
    delay = badgeRecoveryDelay(0)
  } finally {
    clearTimeout(timeout)
    job.controller.signal.removeEventListener('abort', cancel)
  }
  if (jobs.get(job.source) !== job) return
  if (delay !== null && job.attempt < MAX_ATTEMPTS && !retired()) schedule(job, delay)
  else finish(job, null)
}

function drain() {
  for (const job of jobs.values()) {
    if (retired()) { finish(job, null); continue }
    if (running >= MAX_ACTIVE) break
    if (!job.ready) continue
    job.ready = false
    job.attempt++
    running++
    void run(job).finally(() => { running--; drain() })
  }
}

/** Only called after the normal lazy image has failed. Cancels when its last consumer leaves. */
export function recoverStaticBadge(source: string, listener: (image: Blob | null) => void) {
  if (retired() || !validSource(source)) return () => {}
  let job = jobs.get(source)
  if (!job) {
    if (jobs.size >= MAX_PENDING) return () => {}
    job = { source, listeners: new Set(), controller: new AbortController(), attempt: 0, ready: false }
    jobs.set(source, job)
    schedule(job, 2_500)
  }
  const current = job
  current.listeners.add(listener)
  return () => {
    current.listeners.delete(listener)
    if (!current.listeners.size && jobs.get(source) === current) {
      if (current.timer) clearTimeout(current.timer)
      jobs.delete(source)
      current.controller.abort()
    }
  }
}
