'use client'
import { setCurrentDocumentUploadView } from './web-account-upload-view'

import {
  CONTENT_IMAGE_COMPRESSION_TARGET,
  CONTENT_IMAGE_MAX_FILE_SIZE,
  CONTENT_IMAGE_COMPRESSION_THRESHOLD,
  CONTENT_IMAGE_ERROR_MESSAGES,
  CONTENT_IMAGE_UPLOAD_TIMEOUT_MS,
  contentImageKind,
  isContentImageHeic,
  isContentImageMimeType,
  type ContentImageUploadErrorCode,
} from '@/lib/content-image-upload'
import { validateContentImageFileMetadata } from '@/lib/content-image-upload'

const MAX_COMPRESSION_DIMENSION = 4096
const MAX_COMPRESSION_PASSES = 7

export type ContentImageProcessingPhase = 'processing' | 'compressing'
export type ContentImageUploadPhase = ContentImageProcessingPhase | 'queued' | 'uploading'
export type ContentImageUploadOptions = Readonly<{
  gifUploadEndpoint?: string
  gifSignatureVerified?: boolean
  onTransferProgress?: (percent: number) => void
  signal?: AbortSignal
  timeoutMs?: number
}>

export type ClipboardImageReadErrorCode = 'UNSUPPORTED' | 'PERMISSION'

export class ClipboardImageReadError extends Error {
  constructor(public readonly code: ClipboardImageReadErrorCode) {
    super(code)
    this.name = 'ClipboardImageReadError'
  }
}

export class ContentImageClientError extends Error {
  constructor(public readonly code: ContentImageUploadErrorCode, message: string) {
    super(message)
    this.name = 'ContentImageClientError'
  }
}

type DecodedImage = {
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}

function clientError(code: ContentImageUploadErrorCode) {
  return new ContentImageClientError(code, CONTENT_IMAGE_ERROR_MESSAGES[code])
}

function createAbortError() {
  const error = new Error('CONTENT_IMAGE_UPLOAD_ABORTED')
  error.name = 'AbortError'
  return error
}

export function isContentImageAbortError(error: unknown) {
  return error instanceof Error && (error.name === 'AbortError' || error.message === 'CONTENT_IMAGE_UPLOAD_ABORTED')
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw createAbortError()
}

function abortablePromise<T>(promise: Promise<T>, signal?: AbortSignal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(createAbortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(createAbortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function createUploadDeadline(options: ContentImageUploadOptions = {}) {
  const controller = new AbortController()
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.min(Math.max(Number(options.timeoutMs), 1), CONTENT_IMAGE_UPLOAD_TIMEOUT_MS)
    : CONTENT_IMAGE_UPLOAD_TIMEOUT_MS
  let timedOut = false
  const abortFromCaller = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', abortFromCaller, { once: true })
  }
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abortFromCaller)
    },
  }
}

function fileBaseName(name: string) {
  const normalized = name.replace(/\\/g, '/').split('/').pop() || 'image'
  const dot = normalized.lastIndexOf('.')
  return (dot > 0 ? normalized.slice(0, dot) : normalized).slice(0, 120) || 'image'
}

function compressionOutputType(file: File) {
  const kind = contentImageKind(file)
  if (kind === 'png' || kind === 'webp') return 'image/webp' as const
  return 'image/jpeg' as const
}

function compressionOutputExtension(contentType: string) {
  return contentType === 'image/webp' ? 'webp' : 'jpg'
}

async function decodeImage(file: File, signal?: AbortSignal): Promise<DecodedImage> {
  throwIfAborted(signal)
  const objectUrl = URL.createObjectURL(file)

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmapPromise = createImageBitmap(file, { imageOrientation: 'from-image' }).then((bitmap) => {
        // AbortSignal cannot cancel createImageBitmap itself. If it resolves after
        // cancellation, close the late bitmap before surfacing the abort.
        if (signal?.aborted) {
          bitmap.close()
          throw createAbortError()
        }
        return bitmap
      })
      const bitmap = await abortablePromise(bitmapPromise, signal)
      throwIfAborted(signal)
      URL.revokeObjectURL(objectUrl)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      }
    } catch (error) {
      if (isContentImageAbortError(error)) {
        URL.revokeObjectURL(objectUrl)
        throw error
      }
      // Some Safari/WebView versions cannot create an ImageBitmap for HEIC;
      // the HTMLImageElement path below still works where native decoding does.
    }
  }

  throwIfAborted(signal)

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      let settled = false
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort)
        element.onload = null
        element.onerror = null
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        element.src = ''
        reject(createAbortError())
      }
      element.decoding = 'async'
      element.onload = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve(element)
      }
      element.onerror = () => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error('IMAGE_DECODE_FAILED'))
      }
      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      element.src = objectUrl
    })
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    }
  } catch (error) {
    URL.revokeObjectURL(objectUrl)
    throw error
  }
}

function scaledDimensions(width: number, height: number, scale: number) {
  const boundedScale = Math.min(
    scale,
    MAX_COMPRESSION_DIMENSION / Math.max(width, height),
  )
  return {
    width: Math.max(1, Math.round(width * boundedScale)),
    height: Math.max(1, Math.round(height * boundedScale)),
  }
}

function canvasBlob(canvas: HTMLCanvasElement, contentType: string, quality: number, signal?: AbortSignal) {
  throwIfAborted(signal)
  return new Promise<Blob | null>((resolve, reject) => {
    let settled = false
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(createAbortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      canvas.toBlob((blob) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(blob)
      }, contentType, quality)
    } catch (error) {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
  })
}

async function encodeAtQuality(
  canvas: HTMLCanvasElement,
  preferredType: string,
  quality: number,
  signal?: AbortSignal,
) {
  const preferred = await canvasBlob(canvas, preferredType, quality, signal)
  if (preferred && preferred.size > 0) return preferred
  if (preferredType === 'image/jpeg') return null
  return canvasBlob(canvas, 'image/jpeg', quality, signal)
}

async function compressImageFile(file: File, signal?: AbortSignal) {
  const decoded = await decodeImage(file, signal)
  try {
    throwIfAborted(signal)
    if (!decoded.width || !decoded.height) throw new Error('IMAGE_DIMENSIONS_INVALID')
    const canvas = document.createElement('canvas')
    const contentType = compressionOutputType(file)
    let scale = 1
    let best: Blob | null = null

    for (let pass = 0; pass < MAX_COMPRESSION_PASSES; pass += 1) {
      throwIfAborted(signal)
      const dimensions = scaledDimensions(decoded.width, decoded.height, scale)
      canvas.width = dimensions.width
      canvas.height = dimensions.height
      const context = canvas.getContext('2d', { alpha: true })
      if (!context) throw new Error('CANVAS_UNAVAILABLE')
      context.clearRect(0, 0, dimensions.width, dimensions.height)
      context.drawImage(decoded.source, 0, 0, dimensions.width, dimensions.height)

      for (const quality of [0.84, 0.74, 0.64, 0.54, 0.44]) {
        throwIfAborted(signal)
        const blob = await encodeAtQuality(canvas, contentType, quality, signal)
        if (!blob) continue
        if (!best || blob.size < best.size) best = blob
        if (blob.size <= CONTENT_IMAGE_COMPRESSION_TARGET) {
          return new File(
            [blob],
            `${fileBaseName(file.name)}.${compressionOutputExtension(blob.type)}`,
            { type: blob.type, lastModified: file.lastModified || Date.now() },
          )
        }
      }

      // Keep the aspect ratio and reduce dimensions only when quality alone
      // cannot reach the target. No crop or forced square conversion occurs.
      scale *= 0.8
    }

    if (!best || best.size > CONTENT_IMAGE_COMPRESSION_TARGET) {
      throw new Error('COMPRESSION_TARGET_NOT_REACHED')
    }
    return new File(
      [best],
      `${fileBaseName(file.name)}.${compressionOutputExtension(best.type)}`,
      { type: best.type, lastModified: file.lastModified || Date.now() },
    )
  } finally {
    decoded.cleanup()
  }
}

/**
 * Validate a selected browser file, convert natively decodable HEIC/HEIF to
 * JPEG, and compress files above 5MB to a display-safe <=4MB upload. The
 * server remains the final byte-level validator.
 */
export async function prepareContentImageFile(
  file: File,
  onPhase?: (phase: ContentImageProcessingPhase) => void,
  options: { allowServerHeicDecode?: boolean; signal?: AbortSignal } = {},
) {
  throwIfAborted(options.signal)
  const validation = validateContentImageFileMetadata(file)
  if (!validation.ok) throw clientError(validation.code)

  const heic = isContentImageHeic(file)
  const shouldCompress = file.size > CONTENT_IMAGE_COMPRESSION_THRESHOLD
  const kind = contentImageKind(file)

  // Preserve animated GIFs. The server's existing animated pipeline handles
  // them without flattening the animation in a browser canvas.
  if (!heic && !shouldCompress) return file
  if (!heic && (kind === 'gif')) return file

  throwIfAborted(options.signal)
  onPhase?.('compressing')
  try {
    return await compressImageFile(file, options.signal)
  } catch (error) {
    if (isContentImageAbortError(error)) throw error
    // Topic-activity uploads are decoded by the server's Sharp/libheif path.
    // Preserve the validated original only when browser HEIC decoding fails;
    // every other upload path keeps its established browser conversion rule.
    if (heic && options.allowServerHeicDecode) return file
    throw clientError(heic ? 'HEIC_CONVERSION_FAILED' : 'IMAGE_PROCESSING_FAILED')
  }
}

function clipboardImageExtension(type: string) {
  const normalized = type.toLowerCase().split(';', 1)[0]
  if (normalized === 'image/jpeg' || normalized === 'image/jpg' || normalized === 'image/pjpeg') return 'jpg'
  if (normalized === 'image/webp') return 'webp'
  if (normalized === 'image/gif') return 'gif'
  if (normalized === 'image/avif') return 'avif'
  if (normalized === 'image/heic') return 'heic'
  if (normalized === 'image/heif') return 'heif'
  return 'png'
}

export function createClipboardImageFile(blob: Blob, type: string, index: number, timestamp = Date.now()) {
  const normalizedType = type.trim().toLowerCase() || blob.type || 'image/png'
  return new File(
    [blob],
    `clipboard-${timestamp}-${index + 1}.${clipboardImageExtension(normalizedType)}`,
    { type: normalizedType, lastModified: timestamp },
  )
}

export function clipboardImageFilesFromPaste(event: ClipboardEvent) {
  const items = event.clipboardData?.items
  if (!items) return []

  const timestamp = Date.now()
  const files: File[] = []
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const itemType = item.type.trim().toLowerCase()
    if (item.kind !== 'file' || !itemType.startsWith('image/')) continue
    const source = item.getAsFile()
    if (!source) continue
    files.push(createClipboardImageFile(source, itemType || source.type || 'image/png', files.length, timestamp))
  }
  return files
}

type ClipboardWithRead = Clipboard & {
  read?: () => Promise<readonly ClipboardItem[]>
}

function isClipboardPermissionError(error: unknown) {
  if (error instanceof Error && ['NotAllowedError', 'SecurityError'].includes(error.name)) return true
  return typeof DOMException !== 'undefined'
    && error instanceof DOMException
    && ['NotAllowedError', 'SecurityError'].includes(error.name)
}

export async function readClipboardImageFiles() {
  const clipboard = typeof navigator !== 'undefined' && navigator.clipboard
    ? navigator.clipboard as ClipboardWithRead
    : null
  if (!clipboard || typeof clipboard.read !== 'function') throw new ClipboardImageReadError('UNSUPPORTED')

  try {
    const items = await clipboard.read()
    const timestamp = Date.now()
    const files: File[] = []
    for (const item of items) {
      const type = item.types.find((candidate) => isContentImageMimeType(candidate))
      if (!type) continue
      try {
        const blob = await item.getType(type)
        if (blob.size <= 0) continue
        files.push(createClipboardImageFile(blob, type, files.length, timestamp))
      } catch (error) {
        if (isClipboardPermissionError(error)) throw new ClipboardImageReadError('PERMISSION')
      }
    }
    return files
  } catch (error) {
    if (error instanceof ClipboardImageReadError) throw error
    throw new ClipboardImageReadError('PERMISSION')
  }
}

const KNOWN_CONTENT_IMAGE_ERROR_CODES = new Set<ContentImageUploadErrorCode>([
  'FILE_REQUIRED',
  'EMPTY_FILE',
  'FILE_UNREADABLE',
  'INVALID_MULTIPART',
  'FILE_TOO_LARGE',
  'UNSUPPORTED_FORMAT',
  'INVALID_FILE',
  'HEIC_CONVERSION_FAILED',
  'IMAGE_PROCESSING_FAILED',
  'NETWORK_UPLOAD_FAILED',
  'UPLOAD_TIMEOUT',
  'UPLOAD_FAILED',
  'UPLOAD_RESPONSE_INVALID',
])

function isKnownContentImageErrorCode(value: unknown): value is ContentImageUploadErrorCode {
  return typeof value === 'string' && KNOWN_CONTENT_IMAGE_ERROR_CODES.has(value as ContentImageUploadErrorCode)
}

function safeServerUploadMessage(value: unknown, code: ContentImageUploadErrorCode) {
  if (typeof value !== 'string') return CONTENT_IMAGE_ERROR_MESSAGES[code]
  const message = value.trim().replace(/\s+/g, ' ')
  if (!message || message.length > 240 || /(?:https?:\/\/|bearer\s|token=|[A-Za-z]:\\|\/Users\/|\/home\/|\/var\/|\/tmp\/)/iu.test(message)) {
    return CONTENT_IMAGE_ERROR_MESSAGES[code]
  }
  return message
}

function uploadErrorFromResponse(data: unknown, response: Pick<Response, 'status'>) {
  const payload = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  const code = isKnownContentImageErrorCode(payload.code)
    ? payload.code
    : response.status === 413
      ? 'FILE_TOO_LARGE'
      : 'UPLOAD_FAILED'
  const message = safeServerUploadMessage(payload.message, code)
  return new ContentImageClientError(code, message)
}

function uploadContentImageWithProgress(form: FormData, signal: AbortSignal, onProgress: (percent: number) => void, endpoint='/api/uploads/content-image'): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const request = new XMLHttpRequest()
    const abort = () => request.abort()
    const cleanup = () => signal.removeEventListener('abort', abort)
    request.open('POST', endpoint)
    setCurrentDocumentUploadView(request)
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(100, Math.floor(100 * event.loaded / event.total)))
    }
    request.onload = () => {
      cleanup()
      const status = request.status
      if (status < 200 || status > 599) {
        reject(new TypeError('Invalid upload response'))
        return
      }
      resolve(new Response(status === 204 || status === 205 || status === 304 ? null : request.responseText, { status }))
    }
    request.onerror = () => { cleanup(); reject(new TypeError('Network upload failed')) }
    request.onabort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')) }
    signal.addEventListener('abort', abort, { once: true })
    try { request.send(form) } catch (reason) { cleanup(); reject(reason) }
  })
}

/**
 * The one browser-to-server content-image upload path. File selection,
 * clipboard paste, and any future editor image entry point all use this
 * helper so validation, compression, multipart fields, and diagnostics stay
 * identical.
 */
export async function uploadContentImage(
  file: File,
  onPhase?: (phase: ContentImageUploadPhase) => void,
  options: ContentImageUploadOptions = {},
) {
  const deadline = createUploadDeadline(options)
  const signal = deadline.signal
  try {
    throwIfAborted(signal)
    onPhase?.('processing')
    let selectedFile=file
    let endpoint='/api/uploads/content-image'
    if(options.gifUploadEndpoint&&options.gifSignatureVerified){
      if(contentImageKind(file)==='gif')endpoint=options.gifUploadEndpoint
    }else if(options.gifUploadEndpoint){
      const header=new Uint8Array(await file.slice(0,6).arrayBuffer())
      if(/^GIF8[79]a$/.test(String.fromCharCode(...header))){
        endpoint=options.gifUploadEndpoint
        if(contentImageKind(file)!=='gif')selectedFile=new File([file],file.name+'.gif',{type:'image/gif',lastModified:file.lastModified})
      }
    }
    if(endpoint==='/api/uploads/post-gif'&&selectedFile.size>CONTENT_IMAGE_MAX_FILE_SIZE){
      deadline.dispose()
      onPhase?.('uploading')
      const {uploadScopedLargeGif}=await import('./activity-gif-client')
      const url=await uploadScopedLargeGif(selectedFile,'/api/uploads/post-gif/chunks',options.signal,sent=>options.onTransferProgress?.(Math.round(sent/selectedFile.size*100)))
      if(url)return {url,mimeType:'image/gif'}
      throw clientError('FILE_TOO_LARGE')
    }
    const preparedFile = await prepareContentImageFile(selectedFile, (phase) => onPhase?.(phase), {
      allowServerHeicDecode: true,
      signal,
    })
    throwIfAborted(signal)
    onPhase?.('uploading')

    const filename = preparedFile.name.trim() || 'photo'
    const makeForm = (part: Blob) => {
      const form = new FormData()
      // Explicitly mark the part as a file. The browser owns Content-Type and
      // must generate the boundary itself.
      form.append('file', part, filename)
      return form
    }
    const send = (form: FormData, useProgress: boolean) => useProgress && options.onTransferProgress && typeof XMLHttpRequest !== 'undefined'
      ? uploadContentImageWithProgress(form, signal, options.onTransferProgress, endpoint)
      : fetch(endpoint, { method: 'POST', body: form, cache: 'no-store', signal })
    const readPayload = (response: Response) => response.json().catch(() => null) as Promise<{
      url?: unknown; mimeType?: unknown; code?: unknown; message?: unknown
    } | null>
    let response = await send(makeForm(preparedFile), true)
    let data = await readPayload(response)

    // An explicit missing-part rejection occurs before decode or storage.
    // Retry only this definitive response once, with independent bytes rather
    // than the original picker-backed File. Never retry ambiguous failures here.
    if (response.status === 400 && data?.code === 'FILE_REQUIRED') {
      throwIfAborted(signal)
      let bytes: ArrayBuffer
      try {
        bytes = await abortablePromise(preparedFile.arrayBuffer(), signal)
      } catch (reason) {
        if (isContentImageAbortError(reason)) throw reason
        throw clientError('FILE_UNREADABLE')
      }
      if (!bytes.byteLength) throw clientError('EMPTY_FILE')
      if (bytes.byteLength !== preparedFile.size) throw clientError('FILE_UNREADABLE')
      throwIfAborted(signal)
      response = await send(makeForm(new Blob([bytes], { type: preparedFile.type })), false)
      data = await readPayload(response)
    }
    throwIfAborted(signal)
    if (!response.ok) throw uploadErrorFromResponse(data, response)
    if (!data || typeof data.url !== 'string' || !data.url.trim()) {
      throw new ContentImageClientError('UPLOAD_RESPONSE_INVALID', CONTENT_IMAGE_ERROR_MESSAGES.UPLOAD_RESPONSE_INVALID)
    }

    return {
      url: data.url,
      mimeType: typeof data.mimeType === 'string' ? data.mimeType : undefined,
    }
  } catch (reason) {
    if (deadline.didTimeout()) throw clientError('UPLOAD_TIMEOUT')
    if (isContentImageAbortError(reason)) throw reason
    if (reason instanceof ContentImageClientError) throw reason
    throw clientError('NETWORK_UPLOAD_FAILED')
  } finally {
    deadline.dispose()
  }
}

export type TopicActivityUploadedAsset = {
  assetId: string
  storageKey: string
  mimeType: string
  width: number
  height: number
  size: number
  url: string
  thumbnailUrl: string
  /** Added after the submission/reply is persisted; never a public COS URL. */
  originalDownloadUrl?: string
  /** Optional authenticated asset-ID endpoint for Web; not a COS signature. */
  previewAccessUrl?: string
  /** Optional authenticated asset-ID endpoint for Web thumbnails. */
  thumbnailAccessUrl?: string
}

/**
 * Upload a topic-activity source without passing it through the forum image
 * compressor.  The API stores the selected bytes as the private original and
 * may create an independent display preview.  Keeping this branch separate is
 * important: the ordinary content-image path intentionally retains its
 * existing 5MB→4MB compression policy.
 */
export async function uploadTopicActivityImage(file: File, input: { activityId: string; purpose: 'FORM_ANSWER' | 'ADMIN_REPLY'; rewardEntryId?: string }, onPhase?: (phase: ContentImageUploadPhase) => void) {
  const validation = validateContentImageFileMetadata(file)
  if (!validation.ok) {
    if (validation.code === 'FILE_TOO_LARGE') {
      throw new ContentImageClientError('FILE_TOO_LARGE', '图片过大，请选择较小原图')
    }
    throw clientError(validation.code)
  }
  onPhase?.('processing')
  onPhase?.('uploading')
  const form = new FormData()
  // Keep the original File object (including its name and bytes).  Preview
  // rendering belongs to the server-side derivative and must not replace the
  // source sent to the private original object.
  form.set('file', file)
  form.set('activityId', input.activityId)
  form.set('purpose', input.purpose)
  if (input.rewardEntryId) form.set('rewardEntryId', input.rewardEntryId)
  let response: Response
  try {
    response = await fetch('/api/uploads/topic-activity-image', { method: 'POST', body: form, cache: 'no-store' })
  } catch {
    throw new ContentImageClientError('NETWORK_UPLOAD_FAILED', CONTENT_IMAGE_ERROR_MESSAGES.NETWORK_UPLOAD_FAILED)
  }
  const payload = await response.json().catch(() => null) as { asset?: Partial<TopicActivityUploadedAsset>; code?: unknown; message?: unknown } | null
  if (!response.ok) throw uploadErrorFromResponse(payload, response)
  const asset = payload?.asset
  if (!asset || typeof asset.assetId !== 'string' || typeof asset.url !== 'string' || typeof asset.thumbnailUrl !== 'string' || typeof asset.storageKey !== 'string' || typeof asset.mimeType !== 'string' || typeof asset.width !== 'number' || typeof asset.height !== 'number' || typeof asset.size !== 'number') {
    throw new ContentImageClientError('UPLOAD_RESPONSE_INVALID', CONTENT_IMAGE_ERROR_MESSAGES.UPLOAD_RESPONSE_INVALID)
  }
  return asset as TopicActivityUploadedAsset
}
