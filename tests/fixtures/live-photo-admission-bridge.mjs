
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtemp, rm, readdir, realpath, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const url = (path) => new URL(path, import.meta.url).href
const aliases = {
  '@/lib/live-photo-admission':'../../lib/live-photo-admission.ts',
  '@/lib/live-photo-transcode':'../../lib/live-photo-transcode.ts',
}
registerHooks({resolve(spec, context, next) {
  if (aliases[spec]) return {url:url(aliases[spec]),shortCircuit:true}
  if (spec.startsWith('@/lib/') || spec === 'sharp' || spec === 'next/server') return {url:url('./live-photo-admission-bridge-mocks.mjs'),shortCircuit:true}
  return next(spec,context)
}})
const route = await import('../../app/api/media/live-photo/route.ts')
const gate = await import('../../lib/live-photo-admission.ts')
const worker = await import('../../lib/live-photo-transcode.ts')
const mock = await import('./live-photo-admission-bridge-mocks.mjs')
const deferred = () => { let resolve; const promise = new Promise(r => { resolve=r }); return {resolve,promise} }
async function until(check) {
  for (let i=0;i<400;i++) { if(await check()) return; await new Promise(r=>setTimeout(r,5)) }
  assert.fail('timed out waiting for observed transition')
}
const endpoint = 'http://127.0.0.1/api/media/live-photo'
function post(auth = true) {
  const form = new FormData()
  form.set('requestId','test-1234567')
  form.set('cover',new File([Buffer.from('fixture')],'cover.jpg'))
  return new Request(endpoint,{method:'POST',body:form,headers:auth?{authorization:'fixture'}:{}})
}
const get = (auth=true) => new Request(endpoint,{headers:auth?{authorization:'fixture'}:{}})
test('actual GET/POST handlers plus worker admission and epoch recovery from pending', async t => {
  const folder = await realpath(await mkdtemp(join(tmpdir(),'ecfc-live-bridge-handler-')))
  process.env.LIVE_PHOTO_DEPLOY_GATE_DIR=folder
  t.after(async()=>{delete process.env.LIVE_PHOTO_DEPLOY_GATE_DIR; await rm(folder,{force:true,recursive:true})})
  const recovered=deferred(), posted=deferred(), getRelease=deferred(), postRelease=deferred()
  mock.controls.recover = async()=>{recovered.resolve();await getRelease.promise}
  mock.controls.create=async()=>{posted.resolve();await postRelease.promise}

  assert.equal((await route.GET(get(false))).status,401)
  assert.equal((await route.POST(post(false))).status,401)
  assert.equal((await route.GET(get())).status,200)
  const post1=route.POST(post())
  await Promise.race([Promise.all([posted.promise,recovered.promise]), post1.then(async r=>assert.fail('unexpected response '+r.status+' '+await r.text()))])
  const token=await gate.freezeLivePhotoAdmission()
  assert.equal(await gate.verifyLivePhotoAdmissionDrain(token),false)
  const reply=await route.POST(post())
  assert.equal(reply.status,503)
  assert.equal(reply.headers.get('retry-after'),'60')
  assert.equal(mock.controls.creates,1)
  assert.equal((await route.GET(get())).status,200)
  assert.equal(mock.controls.recovers,1)
  worker.enqueueLivePhotoTranscode('held-pending')
  await until(()=>worker.activeLivePhotoAssetIds().size===0)
  assert.equal(mock.controls.transcodes,0)
  getRelease.resolve(); await until(()=>mock.controls.scans===1)
  assert.equal(await gate.verifyLivePhotoAdmissionDrain(token),false)
  postRelease.resolve(); assert.equal((await post1).status,202)
  await until(()=>gate.verifyLivePhotoAdmissionDrain(token))
  await assert.rejects(gate.resumeLivePhotoAdmission('11111111-1111-1111-1111-111111111111'),/token/)
  mock.controls.pending=[{id:'held-pending'}]
  mock.controls.recover=async()=>{}
  const workerRelease=deferred()
  mock.controls.transcode=()=>workerRelease.promise
  await gate.resumeLivePhotoAdmission(token)
  assert.equal((await route.GET(get())).status,200)
  await until(()=>mock.controls.transcodes===1)
  assert.equal(mock.controls.recovers,2)
  const again=await gate.freezeLivePhotoAdmission()
  assert.equal(await gate.verifyLivePhotoAdmissionDrain(again),false)
  workerRelease.resolve()
  await until(()=>gate.verifyLivePhotoAdmissionDrain(again))
  assert.deepEqual((await readdir(folder)).sort(),['epoch','paused'])
  const stale = join(folder,'active-99999-fixture')
  await writeFile(stale,'',{flag:'wx',mode:0o600})
  assert.equal(await gate.verifyLivePhotoAdmissionDrain(again),false)
  await unlink(stale) // Synthetic debt only; production never auto-deletes markers.
  await gate.resumeLivePhotoAdmission(again)
  delete process.env.LIVE_PHOTO_DEPLOY_GATE_DIR
  assert.deepEqual(await gate.withLivePhotoAdmission(async()=> 'normal'),{admitted:true,value:'normal'})
})
