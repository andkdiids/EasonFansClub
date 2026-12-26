import { getVideoPartSize, type VideoPartPlan } from './web-post-video-parts'

const endpoint = '/api/media/post-video/upload'
type StatusBody = {state?: string; durationMs?: number}

/** Bound an editor status read, including its body, without cancelling or repeating the upload. */
export async function readPostVideoStatus(assetId: string, signal: AbortSignal, timeoutMs = 8000) {
  const request = new AbortController()
  const abort = () => request.abort(signal.reason)
  if (signal.aborted) throw signal.reason
  signal.addEventListener('abort', abort, {once: true})
  const timeout = setTimeout(() => request.abort(new Error('读取视频状态超时，请重试')), timeoutMs)
  try {
    const response = await fetch(endpoint + '?asset=' + encodeURIComponent(assetId), {
      cache: 'no-store', signal: request.signal,
    })
    const data = response.ok ? await response.json() as StatusBody : null
    if (request.signal.aborted) throw request.signal.reason
    return {status: response.status, data}
  } catch (error) {
    if (request.signal.aborted) throw request.signal.reason
    throw error
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

type Trim = Readonly<{startMs: number; endMs: number}> | null
type Progress = (sentBytes: number, totalBytes: number) => void
type PartPermit = {number: number; url: string; bytes: number; method: 'PUT'}
type UploadState = 'INITIALIZING' | 'UPLOADING' | 'FINALIZING' | 'QUEUED' | 'PROCESSING' | 'READY'
type Reservation = {id: string; state: UploadState; partBytes?: number; partCount?: number}
const abortError = () => new DOMException('上传已暂停', 'AbortError')

async function action<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal,
  })
  if (!response.ok) {
    const failure = await response.json().catch(() => null)
    throw new Error(typeof failure?.message === 'string' ? failure.message : '视频上传未成功，请重试')
  }
  return response.json() as Promise<T>
}

function putPart(permit: PartPermit, blob: Blob, signal: AbortSignal, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {reject(abortError()); return}
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    function finish(error?: Error) {
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve()
    }
    xhr.open('PUT', permit.url)
    xhr.timeout = 115_000
    xhr.upload.onprogress = (event) => onProgress(Math.min(event.loaded, blob.size))
    xhr.onload = () => finish(xhr.status >= 200 && xhr.status < 300 ? undefined : new Error('分片上传失败，请继续上传'))
    xhr.onerror = xhr.ontimeout = () => finish(new Error('网络连接中断，请继续上传'))
    xhr.onabort = () => finish(abortError())
    signal.addEventListener('abort', abort, {once: true})
    // The browser supplies Content-Length from Blob. Setting it explicitly is forbidden.
    try {xhr.send(blob)} catch (error) {finish(error instanceof Error ? error : new Error('分片上传失败'))}
  })
}

function verifiedPermit(permit: PartPermit | undefined, part: number, bytes: number) {
  if (permit?.number !== part || permit?.method !== 'PUT' || permit.bytes !== bytes) throw new Error('上传授权异常，请重试')
  const url = new URL(permit.url)
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+-[0-9]+\.cos\.[a-z0-9-]+\.myqcloud\.com$/.test(url.host)
      || url.username || url.password || url.hash) throw new Error('上传授权异常，请重试')
  return permit
}

/** Retain this instance and its original File across retries. Resume never accepts replacement bytes. */
export function createPostVideoUpload(file: File, trim: Trim, onProgress: Progress, coverTimeMs: number | null = null) {
  const requestId = crypto.randomUUID()
  const approvedTrim = trim ? {...trim} : null
  let active: {controller: AbortController; task: Promise<{id: string; state: UploadState}>} | null = null
  let id: string | undefined
  let attempted = false
  let reserveStarted = false
  let cancelled = false
  let cancellation: Promise<void> | null = null

  async function execute(controller: AbortController) {
    const signal = controller.signal
    reserveStarted = true
    const reservation = await action<Reservation>({action: 'reserve', requestId, bytes: file.size}, signal)
    id = reservation.id
    if (reservation.state === 'QUEUED' || reservation.state === 'PROCESSING' || reservation.state === 'READY') {
      onProgress(file.size, file.size)
      return {id, state: reservation.state}
    }
    const complete = () => action<{state: UploadState}>({
      action: 'complete', asset: id, startMs: approvedTrim?.startMs ?? null, endMs: approvedTrim?.endMs ?? null, coverTimeMs,
    }, signal)
    if (reservation.state === 'FINALIZING') {
      const {state} = await complete()
      onProgress(file.size, file.size)
      return {id, state}
    }
    const {partBytes, partCount} = reservation
    if (reservation.state !== 'UPLOADING' || typeof partBytes !== 'number' || typeof partCount !== 'number'
        || !Number.isSafeInteger(partBytes) || partBytes <= 0 || partCount !== Math.ceil(file.size / partBytes)
        || partCount < 1 || partCount > 1000) throw new Error('暂时无法继续上传这个视频')
    const plan: VideoPartPlan = {declaredBytes: file.size, partBytes, partCount}
    const completeParts = attempted ? (await action<{uploadedParts: number[]}>({action: 'resume', asset: id}, signal)).uploadedParts : []
    attempted = true
    const recorded = new Set(completeParts.filter(n => Number.isSafeInteger(n) && n >= 1 && n <= partCount))
    const loaded = new Map([...recorded].map(n => [n, getVideoPartSize(plan, n)]))
    const report = () => onProgress([...loaded.values()].reduce((sum, size) => sum + size, 0), file.size)
    const pending = Array.from({length: partCount}, (_, i) => i + 1).filter(n => !recorded.has(n))
    report()
    for (let i = 0; i < pending.length; i += 2) {
      const numbers = pending.slice(i, i + 2)
      const {parts} = await action<{parts: PartPermit[]}>({action: 'parts', asset: id, numbers}, signal)
      const batch = await Promise.allSettled(numbers.map(async n => {
        const bytes = getVideoPartSize(plan, n)
        const permit = verifiedPermit(parts.find(p => p.number === n), n, bytes)
        const start = (n - 1) * partBytes
        await putPart(permit, file.slice(start, start + bytes), signal, value => {loaded.set(n, value); report()})
        loaded.set(n, bytes)
        report()
      }))
      const failure = batch.find(result => result.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
    }
    const {state} = await complete()
    return {id, state}
  }

  return {
    get assetId() {return id},
    start() {
      if (cancelled) return Promise.reject(new Error('这次上传已取消'))
      if (active) return active.task
      const controller = new AbortController()
      const task = execute(controller).finally(() => {if (active?.controller === controller) active = null})
      active = {controller, task}
      return task
    },
    pause() {active?.controller.abort()},
    cancel() {
      cancelled = true
      if (cancellation) return cancellation
      const current = active
      current?.controller.abort()
      cancellation = (async () => {
        if (current) await current.task.catch(() => null)
        if (id) await action({action: 'cancel', asset: id})
        // A lost reserve response must not strand the owner's slot for hours.
        else if (reserveStarted) await action({action: 'cancel', requestId, bytes: file.size})
      })().catch(error => {cancellation = null; throw error})
      return cancellation
    },
  }
}
