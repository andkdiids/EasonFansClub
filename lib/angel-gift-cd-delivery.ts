import { resolveAuthorizedCdPreview, type CdPreviewPolicy } from './angel-gift-cd-preview'
import { parseAudioRangeHeader } from './protected-audio'

const idPattern = /^[A-Za-z0-9_-]{1,80}$/
const allowedMedia = new Set(['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/webm'])
const maxMetadataBytes = 1024
const maxClipBytes = 32 * 1024 * 1024
export type Viewer = Readonly<{ id: string; sessionScope: string }>
type Selection = Readonly<{ campaignId: string; prizeId: string }>
type Target = Readonly<{ clipId: string; revision: string }>
type Asset = Readonly<Target & { assetId: string; assetVersion: string; size: number; contentType: string }>
export type Grant = Readonly<{
  viewerId: string
  selection: Selection
  policy: Omit<CdPreviewPolicy, 'nowMs' | 'featureEnabled'>
  asset: Asset
}>
export type Lookup = { by: 'selection'; selection: Selection } | { by: 'clip'; target: Target }
type Slice = Readonly<{ start: number; end: number }>
type StorageFingerprint = Readonly<Pick<Asset, 'assetVersion' | 'size' | 'contentType'>>

type Dependencies = Readonly<{
  siteOrigin: string
  // Next may encode its trusted loopback listener in the route URL.
  // This is not the browser origin and is supplied only by the server adapter.
  transportOrigin?: string
  enabled?: () => boolean
  now: () => number
  currentViewer(request: Request): Promise<Viewer | null>
  // Both lookup modes must resolve visibility/rights for the current viewer
  // and bind the stream to the exact verified private object revision.
  lookup(viewer: Viewer, lookup: Lookup): Promise<Grant | null>
  statPrivateClip(asset: Asset, signal: AbortSignal): Promise<StorageFingerprint | null>
  openPrivateClipSlice(asset: Asset, slice: Slice, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>
}>

const id = (v: unknown): v is string => typeof v === 'string' && idPattern.test(v)
const noStore = () => new Headers({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
function unavailable(method: string) {
  const headers = noStore()
  headers.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(method === 'HEAD' ? null : JSON.stringify({ ok: false, code: 'CD_PREVIEW_UNAVAILABLE' }), { status: 404, headers })
}

async function readSelection(request: Request): Promise<Selection | null> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
    || !request.body) return null
  const reader = request.body.getReader()
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let total = 0
    let input = ''
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > maxMetadataBytes) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      input += decoder.decode(chunk.value, { stream: true })
    }
    input += decoder.decode()
    const value: unknown = JSON.parse(input)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const r = value as Record<string, unknown>
    if (Object.keys(r).length !== 2 || !id(r.campaignId) || !id(r.prizeId)) return null
    return Object.freeze({ campaignId: r.campaignId, prizeId: r.prizeId })
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

function exactStream(body: ReadableStream<Uint8Array>, expected: number, signal: AbortSignal) {
  const reader = body.getReader()
  let remaining = expected
  let finished = false
  function cleanup() {
    if (finished) return false
    finished = true
    signal.removeEventListener('abort', abort)
    return true
  }
  function abort() {
    if (cleanup()) void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) { controller.error(new Error('Clip stream stopped')); return }
      try {
        const chunk = await reader.read()
        if (finished) { controller.error(new Error('Clip stream stopped')); return }
        if (chunk.done || chunk.value.byteLength > remaining) {
          controller.error(new Error('Clip delivery length mismatch'))
          abort()
          return
        }
        remaining -= chunk.value.byteLength
        controller.enqueue(chunk.value)
        if (remaining === 0) {
          controller.close()
          abort()
        }
      } catch {
        controller.error(new Error('Clip delivery failed'))
        abort()
      }
    },
    cancel() { abort() },
  })
}

// Factory only: no route calls this and the default does not even resolve auth.
// No private keys, evidence IDs, URLs or headers supplied by storage are sent.
export function createAngelGiftCdDelivery(deps: Dependencies) {
  function enabled(request: Request) {
    return !request.signal.aborted && deps.enabled?.() === true
  }
  function sameOrigin(request: Request, requireOrigin: boolean) {
    if (new URL(request.url).origin !== (deps.transportOrigin ?? deps.siteOrigin)) return false
    const origin = request.headers.get('origin')
    const site = request.headers.get('sec-fetch-site')
    return (requireOrigin ? origin === deps.siteOrigin : !origin || origin === deps.siteOrigin)
      && (!site || site === 'same-origin' || site === 'none')
  }
  async function authorize(request: Request, query: Lookup) {
    const viewer = await deps.currentViewer(request)
    if (!viewer || !id(viewer.id) || typeof viewer.sessionScope !== 'string' || !viewer.sessionScope || !enabled(request)) return null
    const grant = await deps.lookup(viewer, query)
    if (!grant || grant.viewerId !== viewer.id || !enabled(request)) return null
    if (query.by === 'selection' && (query.selection.campaignId !== grant.selection.campaignId
      || query.selection.prizeId !== grant.selection.prizeId)) return null
    const preview = resolveAuthorizedCdPreview({ ...grant.policy, featureEnabled: true, nowMs: deps.now() })
    if (!preview) return null
    const asset = grant.asset
    if (asset.clipId !== preview.clipId || asset.revision !== preview.revision
      || !id(asset.assetId) || !id(asset.assetVersion) || !Number.isSafeInteger(asset.size)
      || asset.size < 1 || asset.size > maxClipBytes || !allowedMedia.has(asset.contentType)) return null
    if (query.by === 'clip' && (query.target.clipId !== preview.clipId || query.target.revision !== preview.revision)) return null
    return { viewerId: viewer.id, sessionScope: viewer.sessionScope, preview, asset: Object.freeze({ ...asset }) }
  }
  async function verifyStoredClip(request: Request, query: Lookup) {
    const grant = await authorize(request, query)
    if (!grant) return null
    const { asset } = grant
    const stored = await deps.statPrivateClip(asset, request.signal)
    if (!stored || stored.assetVersion !== asset.assetVersion || stored.size !== asset.size
      || stored.contentType !== asset.contentType || !enabled(request)) return null
    // Recheck after external storage IO before sending any private metadata or bytes.
    const confirmed = await authorize(request, query)
    if (!confirmed || confirmed.viewerId !== grant.viewerId || confirmed.sessionScope !== grant.sessionScope
      || confirmed.asset.assetId !== asset.assetId || confirmed.asset.assetVersion !== asset.assetVersion
      || confirmed.asset.size !== asset.size || confirmed.asset.contentType !== asset.contentType) return null
    return confirmed
  }
  return {
    async preflight(request: Request) {
      try {
        if (request.method !== 'POST' || !enabled(request) || !sameOrigin(request, true)) return unavailable(request.method)
        const url = new URL(request.url)
        if (url.pathname !== '/api/angel-gift/cd-preview' || url.search) return unavailable(request.method)
        const selection = await readSelection(request)
        if (!selection) return unavailable(request.method)
        const grant = await verifyStoredClip(request, { by: 'selection', selection })
        if (!grant) return unavailable(request.method)
        const headers = noStore()
        headers.set('Content-Type', 'application/json; charset=utf-8')
        return new Response(JSON.stringify({ ok: true, preview: grant.preview }), { headers })
      } catch {
        return unavailable(request.method)
      }
    },
    async stream(request: Request, clipId: string) {
      try {
        if ((request.method !== 'GET' && request.method !== 'HEAD') || !enabled(request)
          || !sameOrigin(request, false) || !id(clipId)) return unavailable(request.method)
        const url = new URL(request.url)
        const revision = url.searchParams.get('revision')
        if (!id(revision) || url.pathname !== `/api/angel-gift/cd-preview/${clipId}/audio`
          || url.search !== `?revision=${revision}`) return unavailable(request.method)
        const target = { clipId, revision }
        const lookup: Lookup = { by: 'clip', target }
        const confirmed = await verifyStoredClip(request, lookup)
        if (!confirmed) return unavailable(request.method)
        const { asset } = confirmed
        const range = parseAudioRangeHeader(request.headers.get('range'), asset.size)
        const headers = noStore()
        headers.set('Accept-Ranges', 'bytes')
        if (range && 'invalid' in range) {
          headers.set('Content-Range', `bytes */${asset.size}`)
          headers.set('Content-Length', '0')
          return new Response(null, { status: 416, headers })
        }
        // Never request a whole source by a provider URL or an unbounded slot.
        const slice = range ?? { start: 0, end: asset.size - 1 }
        const size = slice.end - slice.start + 1
        const status = range ? 206 : 200
        headers.set('Content-Type', asset.contentType)
        headers.set('Content-Disposition', 'inline')
        headers.set('Content-Length', String(size))
        if (range) headers.set('Content-Range', `bytes ${slice.start}-${slice.end}/${asset.size}`)
        if (request.method === 'HEAD') return new Response(null, { status, headers })
        const bytes = await deps.openPrivateClipSlice(asset, slice, request.signal)
        // Opening a versioned stream can itself await storage or an access
        // service; do not let it outlive the authorized account context.
        const final = await authorize(request, lookup)
        if (!final || final.viewerId !== confirmed.viewerId || final.sessionScope !== confirmed.sessionScope
          || final.asset.assetId !== asset.assetId || final.asset.assetVersion !== asset.assetVersion
          || final.asset.size !== asset.size || final.asset.contentType !== asset.contentType
          || !enabled(request) || deps.now() >= final.preview.expiresAtMs) {
          await bytes.cancel().catch(() => undefined)
          return unavailable(request.method)
        }
        return new Response(exactStream(bytes, size, request.signal), { status, headers })
      } catch {
        return unavailable(request.method)
      }
    },
  }
}