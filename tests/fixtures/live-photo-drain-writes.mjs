
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const url = (path) => new URL(path, import.meta.url).href
const aliases = {
  '@/lib/live-photo-admission': '../../lib/live-photo-admission.ts',
  '@/lib/live-photo-transcode': '../../lib/live-photo-transcode.ts',
  '@/lib/live-photo-service': '../../lib/live-photo-service.ts',
}
registerHooks({ resolve(spec, context, next) {
  if (aliases[spec]) return { url: url(aliases[spec]), shortCircuit: true }
  if (spec.startsWith('@/lib/') || spec === 'sharp' || spec === 'next/server') {
    return { url: url('./live-photo-drain-writes-mocks.mjs'), shortCircuit: true }
  }
  return next(spec, context)
} })
const route = await import('../../app/api/media/live-photo/route.ts')
const gate = await import('../../lib/live-photo-admission.ts')
const worker = await import('../../lib/live-photo-transcode.ts')
const { ctl, objects, rows } = await import('./live-photo-drain-writes-mocks.mjs')
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { resolve, promise } }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check) {
  for (let i = 0; i < 400; i++) { if (await check()) return; await sleep(5) }
  assert.fail('timed out waiting for fixture transition')
}
async function withGate(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'ecfc-live-drain-writes-')))
  process.env.LIVE_PHOTO_DEPLOY_GATE_DIR = folder
  t.after(async () => {
    delete process.env.LIVE_PHOTO_DEPLOY_GATE_DIR
    await rm(folder, { force: true, recursive: true })
  })
}
test('multipart source failure keeps admission and cleans up only after the sibling put settles', async t => {
  await withGate(t)
  const hold = deferred(), started = deferred()
  ctl.upload = async key => {
    if (key.endsWith('/source-cover')) throw Error('synthetic first put failure')
    started.resolve()
    await hold.promise
  }
  let post
  try {
    const body = new FormData()
    body.set('requestId', 'fixture-upload-01')
    body.set('cover', new File(['fixture-cover'], 'cover.jpg'))
    body.set('video', new File(['fixture-video'], 'clip.mov'))
    let responseSettled = false
    post = route.POST(new Request('http://127.0.0.1/api/media/live-photo', {
      method: 'POST', body, headers: { 'x-fixture-owner': 'fixture-owner' },
    })).then(response => { responseSettled = true; return response })
    await Promise.race([started.promise, post.then(async response => assert.fail('unexpected ' + response.status + ': ' + await response.text()))])
    const token = await gate.freezeLivePhotoAdmission()
    await sleep(35)
    assert.equal(responseSettled, false)
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(token), false)
    assert.equal(ctl.cleanupCalls, 0)
    hold.resolve()
    assert.equal((await post).status, 503)
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(token), true)
    assert.equal(ctl.cleanupCalls, 1)
    assert.equal(objects.size, 0)
    assert.equal(rows.size, 0)
    await gate.resumeLivePhotoAdmission(token)
  } finally { hold.resolve(); await post }
})
test('result failure keeps old worker admission through its sibling put and never publishes READY', async t => {
  await withGate(t)
  const hold = deferred(), started = deferred()
  ctl.upload = async key => {
    if (key.endsWith('/cover.webp')) throw Error('synthetic first result put failure')
    if (key.endsWith('/video.mp4')) { started.resolve(); await hold.promise }
  }
  const id = 'drain-worker'
  const row = { id, ownerId: 'fixture-owner', status: 'PENDING', updatedAt: new Date(1000), sourceCoverKey: id + '/source-cover', sourceVideoKey: id + '/source.mov' }
  rows.set(id, row)
  objects.set(row.sourceCoverKey, Buffer.from('fixture-cover'))
  objects.set(row.sourceVideoKey, Buffer.from('fixture-video'))
  try {
    worker.enqueueLivePhotoTranscode(id)
    await started.promise
    const token = await gate.freezeLivePhotoAdmission()
    await sleep(35)
    assert.equal(row.status, 'PROCESSING')
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(token), false)
    hold.resolve()
    await until(() => !worker.activeLivePhotoAssetIds().has(id))
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(token), true)
    assert.equal(row.status, 'FAILED')
    assert.equal(row.videoKey, undefined)
    await gate.resumeLivePhotoAdmission(token)
  } finally { hold.resolve(); await until(() => !worker.activeLivePhotoAssetIds().has(id)) }
})
