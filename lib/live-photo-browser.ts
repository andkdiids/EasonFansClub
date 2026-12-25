import { setCurrentDocumentUploadView } from './web-account-upload-view'
import {
  classifySelection,
  detectImageContainer,
  detectVideoContainer,
  summarizeSelection,
  type ClassifiedSelection,
  type SelectionSummary,
} from './live-photo-probe'
import { readAppleStillIdentifier, readAppleVideoIdentifier, type MediaReadAt } from './apple-live-photo'

export type LivePhotoErrorDetails = {
  assetId?: string
  status?: string
  stage?: string
  errorCode?: string
}

export class LivePhotoClientError extends Error {
  code: string
  details?: LivePhotoErrorDetails

  constructor(code: string, message: string, details?: LivePhotoErrorDetails) {
    super(message)
    this.name = 'LivePhotoClientError'
    this.code = code
    this.details = details
  }
}

/**
 * Transcode failures used to surface as one generic sentence. The codes come
 * from the server job, so the user can be told whether retrying can help and
 * whether the still image can still be posted.
 */
export const LIVE_PHOTO_FAILURE_MESSAGES: Record<string, string> = {
  LIVE_PHOTO_INVALID_MEDIA: '实况视频无法解码，可重试或作为普通图片上传',
  LIVE_PHOTO_TRANSCODE_FAILED: '实况视频处理失败，可重试或作为普通图片上传',
  LIVE_PHOTO_TRANSCODE_TIMEOUT: '实况视频处理超时，可重试或作为普通图片上传',
  LIVE_PHOTO_TRANSCODE_EMPTY: '实况视频处理失败，可重试或作为普通图片上传',
  LIVE_PHOTO_TOO_LARGE: '实况视频处理后超出体积上限，可重试或作为普通图片上传',
  LIVE_PHOTO_FFMPEG_UNAVAILABLE: '服务器暂时无法处理实况视频，请稍后再试',
}

export function livePhotoFailureText(code?: string) {
  return (code && LIVE_PHOTO_FAILURE_MESSAGES[code]) || '实况照片处理失败，可重试或作为普通图片上传'
}

export const LIVE_PHOTO_STATIC_NOTICE = '未能讀取實況效果，已自動轉為普通圖片。'
export const LIVE_PHOTO_ATTEMPT_MS = 90_000
const LIVE_PHOTO_PROBE_MS = 2500

/** Race the operation as well as aborting its I/O: Blob reads and some
 * WebViews' stalled fetch/body reads do not reliably observe AbortSignal. */
export async function withLivePhotoDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
  timeoutMs = LIVE_PHOTO_ATTEMPT_MS,
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let unbind = () => {}
  const stopped = new Promise<never>((_, reject) => {
    const stop = (code: 'ABORTED' | 'TIMEOUT') => {
      reject(new LivePhotoClientError(code, code === 'TIMEOUT' ? '媒体处理超时' : '处理已取消'))
      controller.abort()
    }
    if (outer?.aborted) { stop('ABORTED'); return }
    const abort = () => stop('ABORTED')
    outer?.addEventListener('abort', abort, { once: true })
    unbind = () => outer?.removeEventListener('abort', abort)
    timer = setTimeout(() => stop('TIMEOUT'), timeoutMs)
  })
  try {
    return await Promise.race([stopped, Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new LivePhotoClientError('ABORTED', '处理已取消')
      return work(controller.signal)
    })])
  } finally {
    clearTimeout(timer)
    unbind()
  }
}

export function discardUnattachedLivePhoto(assetId: string) {
  // Only server-acknowledged assets from this pending slot are eligible. The
  // existing owner-only route refuses assets already referenced by posts/drafts.
  void withLivePhotoDeadline(signal => fetch('/api/media/live-photo/' + encodeURIComponent(assetId) + '/cancel', {
    method: 'POST', cache: 'no-store', signal,
  }), undefined, 5_000).catch(() => undefined)
}

export type LivePhotoUploadResult = { assetId: string; status: string }

/** XHR is used deliberately: fetch has no reliable upload progress in browsers. */
export function uploadLivePhotoMedia(params: {
  cover: File | Blob
  video?: File | Blob | null
  requestId: string
  manualPairing?: boolean
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}) {
  return new Promise<LivePhotoUploadResult>((resolve, reject) => {
    if (params.signal?.aborted) { reject(new LivePhotoClientError('ABORTED', '上传已取消')); return }
    const form = new FormData()
    const coverName = params.cover instanceof File ? params.cover.name : 'cover.jpg'
    form.append('cover', params.cover, coverName)
    if (params.video) {
      const videoName = params.video instanceof File ? params.video.name : 'paired.mov'
      form.append('video', params.video, videoName)
    }
    form.append('requestId', params.requestId)
    // Native motion photos carry their own embedded clip; the server extracts
    // and verifies it, so this is never a user-made pairing.
    form.append('manual', params.manualPairing ? '1' : '0')

    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/media/live-photo', true)
    setCurrentDocumentUploadView(xhr)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) params.onProgress?.(Math.min(99, Math.round(event.loaded / event.total * 100)))
    }
    xhr.onerror = () => reject(new LivePhotoClientError('NETWORK', '网络异常，请重试'))
    xhr.onabort = () => reject(new LivePhotoClientError('ABORTED', '上传已取消'))
    xhr.onload = () => {
      let payload: { asset?: { id?: string; status?: string }; code?: string; message?: string } = {}
      try {
        payload = JSON.parse(xhr.responseText || '{}')
      } catch {
        payload = {}
      }
      if (xhr.status < 200 || xhr.status >= 300 || !payload.asset?.id) {
        reject(new LivePhotoClientError(payload.code || 'UPLOAD_FAILED', payload.message || '实况照片上传失败，请重试'))
        return
      }
      params.onProgress?.(100)
      resolve({ assetId: payload.asset.id, status: payload.asset.status || 'PROCESSING' })
    }
    const abort = () => xhr.abort()
    params.signal?.addEventListener('abort', abort, { once: true })
    xhr.onloadend = () => params.signal?.removeEventListener('abort', abort)
    xhr.send(form)
  })
}

export async function waitForLivePhotoAsset(
  assetId: string,
  params: { signal?: AbortSignal; onStatus?: (status: string) => void } = {},
) {
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    if (params.signal?.aborted) throw new LivePhotoClientError('ABORTED', '处理已取消')
    const response = await fetch(`/api/media/live-photo/${assetId}`, { cache: 'no-store', signal: params.signal })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new LivePhotoClientError(payload.code || 'STATUS_FAILED', payload.message || '无法读取媒体处理状态')
    }
    const status = String(payload.asset?.status || 'PENDING')
    params.onStatus?.(status)
    if (status === 'READY') return payload.asset
    if (status === 'FAILED' || status === 'CANCELLED') {
      const errorCode = typeof payload.asset?.errorCode === 'string' ? payload.asset.errorCode : undefined
      throw new LivePhotoClientError('TRANSCODE_FAILED', livePhotoFailureText(errorCode), {
        assetId,
        status,
        stage: typeof payload.asset?.stage === 'string' ? payload.asset.stage : undefined,
        errorCode,
      })
    }
    await new Promise((resolve) => setTimeout(resolve, 1200))
  }
  throw new LivePhotoClientError('TIMEOUT', '媒体处理超时，请在实况照片管理中查看结果')
}

const DETECTION_HEAD_BYTES = 512 * 1024
const DETECTION_TAIL_BYTES = 1024 * 1024
const MAX_META_READ = 4 * 1024 * 1024

async function readHead(file: File) {
  return new Uint8Array(await file.slice(0, Math.min(file.size, DETECTION_HEAD_BYTES)).arrayBuffer())
}

async function readTail(file: File) {
  if (file.size <= DETECTION_HEAD_BYTES) return undefined
  const start = Math.max(DETECTION_HEAD_BYTES, file.size - DETECTION_TAIL_BYTES)
  return new Uint8Array(await file.slice(start).arrayBuffer())
}

/** Structured parser is synchronous; satisfy only the byte ranges it actually
 * requests and rerun it over the sparse cache. Never read image/video payloads
 * just to guess pairing. This bounds read volume and iterations for hostile files. */
async function readAppleFileIdentifier(file: File, parser: (size:number,get:MediaReadAt)=>string|undefined, head:Uint8Array,tail?:Uint8Array) {
  const chunks=[{start:0,bytes:head},...(tail?[{start:file.size-tail.length,bytes:tail}]:[])]
  const requested=new Set<string>()
  let readBytes=0
  for(let step=0;step<48;step++){
    const queued:Array<{offset:number;length:number}>=[]
    const value=parser(file.size,(offset,length)=>{
      const chunk=chunks.find(entry=>entry.start<=offset&&entry.start+entry.bytes.length>=offset+length)
      if(chunk)return chunk.bytes.subarray(offset-chunk.start,offset-chunk.start+length)
      if(!queued.length&&!requested.has(offset+':'+length))queued.push({offset,length})
      return new Uint8Array()
    })
    if(value)return value
    const missing=queued[0]
    if(!missing||missing.length<=0||readBytes+missing.length>MAX_META_READ)break
    const {offset,length}=missing
    requested.add(offset+':'+length)
    readBytes+=length
    const bytes=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer())
    if(bytes.length===length)chunks.push({start:offset,bytes})
  }
  return undefined
}

export async function inspectSelectedLiveVideo(file:File) {
  const head=await readHead(file)
  const videoContainer=detectVideoContainer(head)
  if(videoContainer==='unknown')return {videoContainer,appleIdentifier:undefined}
  const tail=await readTail(file)
  return {videoContainer,appleIdentifier:await readAppleFileIdentifier(file,readAppleVideoIdentifier,head,tail)}
}

// Check the EBML header and its DocType element; client MIME and extension
// are not evidence of a video. The worker still validates the full file.
function isWebmContainer(bytes: Uint8Array) {
  if (bytes[0] !== 0x1a || bytes[1] !== 0x45 || bytes[2] !== 0xdf || bytes[3] !== 0xa3) return false
  function vint(offset: number, stripMarker: boolean) {
    const first = bytes[offset]
    if (!first) return undefined
    let width = 1
    let marker = 0x80
    while (!(first & marker)) { width++; marker >>= 1 }
    // EBML sizes permit up to eight encoded bytes, including non-minimal
    // legal encodings (FFmpeg writes this for a small WebM header). Element
    // IDs remain capped at four; unknown sizes or unsafe numbers fail closed.
    if (width > (stripMarker ? 8 : 4) || offset + width > bytes.length) return undefined
    let value = stripMarker ? first & (marker - 1) : first
    let unknownSize = stripMarker && value === marker - 1
    for (let i = 1; i < width; i++) {
      const next = bytes[offset + i]
      unknownSize = unknownSize && next === 0xff
      value = value * 256 + next
      if (!Number.isSafeInteger(value)) return undefined
    }
    if (unknownSize) return undefined
    return { width, value }
  }
  const size = vint(4, true)
  if (!size) return false
  const start = 4 + size.width
  if (size.value > bytes.length - start) return false
  const end = start + size.value
  for (let pos = start; pos < end;) {
    const id = vint(pos, false)
    if (!id) return false
    const dataSize = vint(pos + id.width, true)
    if (!dataSize) return false
    const data = pos + id.width + dataSize.width
    if (dataSize.value > end - data) return false
    pos = data + dataSize.value
    if (id.value === 0x4282) {
      return dataSize.value === 4 && bytes[data] === 0x77 && bytes[data + 1] === 0x65
        && bytes[data + 2] === 0x62 && bytes[data + 3] === 0x6d
    }
  }
  return false
}

export type DetectedMedia = ClassifiedSelection & {
  gifDetected?: boolean
  file: File
  /** MOV/MP4 that belongs to this still (Apple pairing across one selection). */
  pairedVideo?: File
  /** WebM/EBML is supported by the post video picker, not as a Live Photo clip. */
  webm?: boolean
}

/**
 * Inspect the files exactly as the picker returned them, before the existing
 * image compressor touches them. Nothing here guesses from names: motion
 * photos are recognised from their XMP offset, Apple pairs from the shared
 * content identifier.
 */
export async function detectSelectedMedia(files: readonly File[], normalizeGif=false): Promise<{ items: DetectedMedia[]; summary: SelectionSummary }> {
  const heads = await Promise.all(files.map(file => withLivePhotoDeadline(() => readHead(file), undefined, LIVE_PHOTO_PROBE_MS)
    .catch(() => new Uint8Array())))
  const inspected = await Promise.all(heads.map((head, index) => withLivePhotoDeadline(async () => {
    const file = files[index]
    const video = detectVideoContainer(head) !== 'unknown'
    const tail = video ? await readTail(file) : undefined
    const identifier = video || detectImageContainer(head) === 'heic'
      ? await readAppleFileIdentifier(file, video ? readAppleVideoIdentifier : readAppleStillIdentifier, head, tail)
      : undefined
    return { tail, identifier }
  }, undefined, LIVE_PHOTO_PROBE_MS).catch(() => ({ tail: undefined, identifier: undefined }))))
  const tails = inspected.map(item => item.tail)
  const identifiers = inspected.map(item => item.identifier)
  const gifSignatures = heads.map(head=>normalizeGif&&head.length>=6?/^GIF8[79]a$/.test(String.fromCharCode(...head.subarray(0,6))):undefined)
  const classified = classifySelection(heads.map((head, index) => ({
    head,
    tail: tails[index],
    size: files[index].size,
    mime: gifSignatures[index]?'image/gif':files[index].type,
    appleIdentifier: identifiers[index],
  })))
  const items = classified.map((item, index): DetectedMedia => {
    const webm = isWebmContainer(heads[index])
    return {
      ...item,
      ...(webm ? { kind: 'video', webm } : {}),
      ...(gifSignatures[index]!==undefined?{gifDetected:gifSignatures[index]}:{}),
      file: gifSignatures[index]&&(files[index].type!=='image/gif'||!/\.gif$/i.test(files[index].name))?new File([files[index]],files[index].name+'.gif',{type:'image/gif',lastModified:files[index].lastModified}):files[index],
      pairedVideo: item.pairedVideoIndex === undefined ? undefined : files[item.pairedVideoIndex],
    }
  })
  return { items, summary: summarizeSelection(items) }
}
