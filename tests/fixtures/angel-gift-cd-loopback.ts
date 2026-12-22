import * as assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { TestContext } from 'node:test'
import { createAngelGiftCdDelivery } from '../../lib/angel-gift-cd-delivery'

export function syntheticWave(durationMs: number, frequency = 300) {
  const rate = 8_000
  const samples = Math.round(rate * durationMs / 1000)
  const size = samples * 2
  const audio = Buffer.alloc(44 + size)
  audio.write('RIFF', 0); audio.writeUInt32LE(36 + size, 4)
  audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16)
  audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22)
  audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate * 2, 28)
  audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34)
  audio.write('data', 36); audio.writeUInt32LE(size, 40)
  for (let i = 0; i < samples; i++) audio.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * frequency / rate) * 1000), 44 + 2 * i)
  return audio
}

export const endpoint = '/api/angel-gift/cd-preview'
export const clip = { clipId: 'clip-fixture', revision: 'revision-blue', songId: 'song-fixture' }
export const streamPath = endpoint + '/clip-fixture/audio?revision=revision-blue'
export const selection = { campaignId: 'campaign-fixture', prizeId: 'prize-fixture' }
export const authorized = { cookie: 'fixture-user=viewer-a' }

export async function cdDeliveryFixture(t: TestContext, options: { durationMs?: number; initialNow?:number; validMs?:number; staticResponse?: (request: Request) => Response | undefined; canonicalizeRequest?: (request: Request) => Request } = {}) {
  const durationMs = options.durationMs ?? 1000
  const audio = syntheticWave(durationMs)
  let origin = ''
  const baseNow=options.initialNow??1000
  const expiry=baseNow+(options.validMs??500)
  let now = baseNow
  let enabled = true
  let revoked = false
  let hide = false
  let switchInStat = false
  let switchInOpen = false
  let cancels = 0
  let wrongObject = false
  let reads = 0
  let authorizations = 0
  const opened: { start: number; end: number }[] = []
  const asset = { ...clip, assetId: 'private-fixture-only', assetVersion: 'immutable-storage-rev',
    size: audio.length, contentType: 'audio/wav' }
  const server = createServer(async (incoming, outgoing) => {
    const abort = new AbortController()
    outgoing.once('close', () => { if (!outgoing.writableFinished) abort.abort() })
    const headers = new Headers()
    for (const [key, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(key, value)
    const requestOptions: RequestInit & { duplex?: 'half' } = { method: incoming.method, headers, signal: abort.signal }
    if (incoming.method === 'POST') { requestOptions.body = Readable.toWeb(incoming) as ReadableStream; requestOptions.duplex = 'half' }
    const originalRequest = new Request(new URL(incoming.url || '/', origin), requestOptions)
    const request = options.canonicalizeRequest?.(originalRequest) ?? originalRequest
    try {
      const staticResponse = options.staticResponse?.(request)
      const r = staticResponse ?? (incoming.url?.split('?')[0] === endpoint ? await delivery.preflight(request) : await delivery.stream(request, clip.clipId))
      outgoing.writeHead(r.status, Object.fromEntries(r.headers))
      if (r.body) await pipeline(Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]), outgoing)
      else outgoing.end()
    } catch { outgoing.destroy() }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  origin = 'http://127.0.0.1:' + address.port
  const delivery = createAngelGiftCdDelivery({
    siteOrigin: origin,
    enabled: () => enabled,
    now: () => now,
    async currentViewer(request) {
      authorizations += 1
      return request.headers.get('cookie') === authorized.cookie
        ? { id: 'viewer-a', sessionScope: (switchInStat && reads > 0) || (switchInOpen && opened.length > 0) ? 'scope-b' : 'scope-a' } : null
    },
    async lookup(viewer, query) {
      if (query.by === 'selection' && (query.selection.campaignId !== selection.campaignId || query.selection.prizeId !== selection.prizeId)) return null
      return {
        viewerId: viewer.id,
        selection,
        asset,
        policy: {
          viewerAllowed: true, visibility: hide ? 'HIDDEN' : 'BROWSABLE',
          binding: { ...clip, enabled: true, requestedMs: durationMs, startMs: 5000 },
          song: { id: clip.songId, published: true, title: 'Generated tone', artist: 'Synthetic' },
          rights: { ...clip, approved: true, revoked, scope: 'ANGEL_GIFT_CD_PREVIEW', viewerInScope: true,
            startsAtMs: baseNow-500, expiresAtMs: expiry, excerptStartMs: 5000, excerptEndMs: 5000 + durationMs, evidenceRef: 'fixture-evidence-only' },
          clip: { ...clip, storage: 'PRIVATE_PRECLIPPED', verified: true, sourceStartMs: 5000, playableDurationMs: durationMs },
        },
      }
    },
    async statPrivateClip() {
      reads += 1
      return { assetVersion: wrongObject ? 'different-object' : asset.assetVersion, size: asset.size, contentType: asset.contentType }
    },
    async openPrivateClipSlice(storage, slice) {
      assert.equal(storage.assetId, asset.assetId)
      opened.push({ ...slice })
      return new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new Uint8Array(audio.subarray(slice.start, slice.end + 1))); if (!switchInOpen) controller.close() },
        cancel() { cancels += 1 },
      })
    },
  })
  const url = (path = streamPath) => origin + path
  const preflight = (overrides: RequestInit = {}, body: unknown = selection) => fetch(url(endpoint), {
    method: 'POST', headers: { ...authorized, origin, 'content-type': 'application/json' }, body: JSON.stringify(body), ...overrides,
  })
  return { audio, opened, url, preflight, getReads: () => reads, getAuthorizations: () => authorizations,
    hide: () => { hide = true }, revoke: () => { revoked = true }, expire: () => { now = expiry },
    disable: () => { enabled = false }, driftDuringStat: () => { switchInStat = true }, wrongObject: () => { wrongObject = true }, driftDuringOpen: () => { switchInOpen = true }, getCancels: () => cancels }
}
