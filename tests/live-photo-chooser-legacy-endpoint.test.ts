
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import ts from 'typescript'
import { first, jpeg, movie, second } from './fixtures/apple-live-photo-media'

const localRequire = createRequire(import.meta.url)
function load<T>(url: string, mocks: Record<string, unknown>): T {
  const source = readFileSync(new URL(url, import.meta.url), 'utf8')
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const isolatedModule = { exports: {} }
  new Function('module', 'exports', 'require', js)(isolatedModule, isolatedModule.exports, (name: string) => {
    if (Object.hasOwn(mocks, name)) return mocks[name]
    if (name.startsWith('node:')) return localRequire(name)
    throw new Error('Unexpected external dependency ' + name)
  })
  return isolatedModule.exports as T
}

test('selector payloads enter the existing authenticated multipart route and unchanged upload queue', async () => {
  const config = { enabled: true, maxUploadBytes: 10 * 1024 * 1024, maxDurationSeconds: 5 }
  const stored = new Map<string, Buffer>(), enqueued: string[] = []
  const created: Array<{ id: string; pairing: string; sourceCoverKey: string; sourceVideoKey: string }> = []
  const probe = load('../lib/live-photo-probe.ts', {
    './apple-live-photo': load('../lib/apple-live-photo.ts', {}),
  })
  const transcode = { enqueueLivePhotoTranscode: (id: string) => enqueued.push(id), recoverUnfinishedLivePhotos: async () => 0 }
  const service = load('../lib/live-photo-service.ts', {
    '@/lib/live-photo-config-store': { getLivePhotoConfig: async () => config },
    '@/lib/live-photo-markers': {},
    '@/lib/post-composer-lifecycle': { lockComposerOwner: async () => { throw new Error('unexpected draft lock during upload') } },
    '@/lib/post-draft-lifecycle-v2': { activeLifecycleDraftReferencesMedia: async () => { throw new Error('unexpected draft lookup during upload') } },
    '@/lib/live-photo-probe': probe,
    '@/lib/live-photo-access': {},
    '@/lib/live-photo-ffmpeg': { probeVideoWithFfmpeg: async () => null },
    '@/lib/media-url': { toPublicMediaUrl: (value: string) => value },
    '@/lib/live-photo-storage': {
      uploadPrivateLivePhotoObject: async ({ key, body }: { key: string; body: Buffer }) => {
        stored.set(key, Buffer.from(body))
        return key
      },
      deleteLivePhotoObjects: async (keys: readonly string[]) => keys.forEach((key) => stored.delete(key)),
    },
    '@/lib/live-photo-transcode': transcode,
    '@/lib/prisma': { prisma: { livePhotoAsset: {
      findUnique: async () => null,
      create: async ({ data }: { data: typeof created[number] }) => { created.push(data); return data },
    } } },
  })
  const route = load<{ POST(request: Request): Promise<Response> }>('../app/api/media/live-photo/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/security': {
      requireRequestUser: async (request: Request) => request.headers.get('x-fixture-owner')
        ? { user: { id: 'fixture-owner', role: 'USER' } } : { response: Response.json({}, { status: 401 }) },
      enforceApiRateLimit: async () => null, isAdminRole: () => false,
    },
    '@/lib/live-photo-config-store': { getLivePhotoConfig: async () => config },
    '@/lib/live-photo-config': { publicLivePhotoConfig: (value: unknown) => value },
    '@/lib/live-photo-service': service,
    '@/lib/live-photo-admission': {
      withLivePhotoAdmission: async (work: () => Promise<unknown>) => ({ admitted: true, value: await work() }),
    },
    '@/lib/live-photo-transcode': transcode,
  })
  function upload(suffix: string, motion: Uint8Array, manual: boolean, authenticated = true) {
    const body = new FormData()
    body.set('cover', new File([Uint8Array.from(jpeg(first))], 'still.jpg', { type: 'image/jpeg' }))
    body.set('video', new File([Uint8Array.from(motion)], 'clip.mov', { type: 'video/quicktime' }))
    body.set('manual', manual ? '1' : '0')
    body.set('requestId', 'fixture-request-' + suffix)
    return route.POST(new Request('http://127.0.0.1/api/media/live-photo', {
      method: 'POST', body, headers: authenticated ? { 'x-fixture-owner': 'fixture-owner' } : {},
    }))
  }
  const matching = movie(first, false), substitute = movie(second, false)
  assert.equal((await upload('unauth', matching, false, false)).status, 401)
  assert.equal((await upload('bad-video', Buffer.from('not a video'), true)).status, 400)
  assert.equal(stored.size, 0)
  const original = await upload('original', matching, false)
  const manual = await upload('manual', substitute, true)
  assert.equal(original.status, 202)
  assert.equal(manual.status, 202)
  assert.equal((await original.json()).asset.pairing, 'APPLE')
  assert.equal((await manual.json()).asset.pairing, 'MANUAL')
  assert.deepEqual(enqueued, created.map(({ id }) => id))
  assert.equal(stored.size, 4)
  assert.deepEqual(stored.get(created[0].sourceCoverKey), jpeg(first))
  assert.deepEqual(stored.get(created[0].sourceVideoKey), matching)
  assert.deepEqual(stored.get(created[1].sourceCoverKey), jpeg(first))
  assert.deepEqual(stored.get(created[1].sourceVideoKey), substitute)
  // Preserve the existing API for older clients; only the new browser chooser
  // requires explicit user confirmation before sending this fallback request.
  const existingFallback = await upload('old-client', substitute, false)
  assert.equal(existingFallback.status, 202)
  assert.equal((await existingFallback.json()).asset.pairing, 'MANUAL')
  assert.deepEqual(stored.get(created[2].sourceVideoKey), substitute)
})
