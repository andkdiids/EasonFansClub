import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'

test('private media storage wrapper round-trips and ranges against an isolated COS double', async () => {
  const source = readFileSync(new URL('../lib/live-photo-storage.ts', import.meta.url), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
  const objects = new Map<string, { body: Buffer; contentType: string }>()
  class IsolatedCOS {
    async putObject(input: { Key: string; Body: Buffer; ContentType: string; ACL: string; CacheControl: string }) {
      assert.equal(input.ACL, 'private')
      assert.equal(input.CacheControl, 'private, no-store, max-age=0')
      objects.set(input.Key, { body: Buffer.from(input.Body), contentType: input.ContentType })
    }
    headObject(input: { Key: string }, callback: (error: Error | null, result?: object) => void) {
      const object = objects.get(input.Key)
      if (!object) return callback(new Error('not found'))
      callback(null, { headers: { 'content-length': String(object.body.length) } })
    }
    getObject(input: { Key: string; Range?: string }, callback: (error: Error | null, result?: object) => void) {
      const object = objects.get(input.Key)
      if (!object) return callback(new Error('not found'))
      const range = input.Range?.match(/^bytes=(\d+)-(\d+)$/)
      const body = range ? object.body.subarray(Number(range[1]), Number(range[2]) + 1) : object.body
      callback(null, { Body: body, headers: { 'content-type': object.contentType } })
    }
  }
  const modules: Record<string, unknown> = {
    'cos-nodejs-sdk-v5': { __esModule: true, default: IsolatedCOS },
    '@/lib/tencent-cos': { readCosEnv: () => 'isolated-only', deleteFromCos: async (key: string) => { objects.delete(key) } },
  }
  const isolatedModule = { exports: {} as {
    uploadPrivateLivePhotoObject: (input: { key: string; body: Buffer; contentType: string }) => Promise<string>
    headPrivateLivePhotoObject: (key: string) => Promise<number>
    readPrivateLivePhotoObject: (input: { key: string; range: { start: number; end: number; total: number } | null }) => Promise<{ body: Buffer; status: number; contentRange: string | null }>
    deleteLivePhotoObjects: (keys: string[]) => Promise<void>
  } }
  // Exercise the original, unconfigured storage path without exposing the host environment.
  runInNewContext(js, { module: isolatedModule, exports: isolatedModule.exports, require: (name: string) => modules[name], process: { env: {} }, Buffer, setTimeout, clearTimeout })
  const storage = isolatedModule.exports
  const bytes = Buffer.from('synthetic private media for isolated storage')
  const key = 'isolated/live/clip.mp4'
  assert.equal(await storage.uploadPrivateLivePhotoObject({ key, body: bytes, contentType: 'video/mp4' }), key)
  assert.equal(await storage.headPrivateLivePhotoObject(key), bytes.length)
  const full = await storage.readPrivateLivePhotoObject({ key, range: null })
  const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex')
  assert.equal(sha(full.body), sha(bytes))
  assert.equal(full.status, 200)
  const partial = await storage.readPrivateLivePhotoObject({ key, range: { start: 3, end: 12, total: bytes.length } })
  assert.deepEqual(partial.body, bytes.subarray(3, 13))
  assert.equal(partial.status, 206)
  assert.equal(partial.contentRange, `bytes 3-12/${bytes.length}`)
  await assert.rejects(storage.uploadPrivateLivePhotoObject({ key: '../outside.mp4', body: bytes, contentType: 'video/mp4' }), /LIVE_PHOTO_KEY_INVALID/)
  await storage.deleteLivePhotoObjects([key])
  assert.equal(objects.size, 0)
})
