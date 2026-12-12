
import { createServer } from 'node:http'
import fs from 'node:fs'
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const root=process.cwd()
const requireFromFixture=createRequire(join(root,'package.json'))
const ts=requireFromFixture('typescript')
const Cos=requireFromFixture('cos-nodejs-sdk-v5')
const calls=[]
function load(file, modules={}) {
  const source=fs.readFileSync(join(root,file),'utf8')
  const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  const isolatedModule={exports:{}}
  new Function('module','exports','require',js)(isolatedModule,isolatedModule.exports,spec=>{
    if (Object.hasOwn(modules,spec)) return modules[spec]
    if (spec.startsWith('node:')) return requireFromFixture(spec)
    throw Error('Unexpected dependency '+spec)
  })
  return isolatedModule.exports
}
const gate=load('lib/live-photo-admission.ts')
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const pending=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise}}
const actualSetTimeout=globalThis.setTimeout
const inProgress=pending()
const release=pending()
let testServer
let responseHeld
const puts=[]
test('real COS SDK acknowledges completed/rejected puts, preserves uncertain timeout debt, and leaves ordinary uploads unchanged', async t=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),'ecfc-live-cos-timeout-')))
  process.env.LIVE_PHOTO_DEPLOY_GATE_DIR=dir
  t.after(async()=>{
    globalThis.setTimeout=actualSetTimeout
    delete process.env.LIVE_PHOTO_DEPLOY_GATE_DIR
    release.resolve()
    testServer?.closeAllConnections()
    await new Promise(r=>testServer.close(r))
    await rm(dir,{recursive:true,force:true})
  })
  testServer=createServer((req,res)=>{
    if(req.method!=='PUT') {res.writeHead(405).end();return}
    const parts=[]
    req.on('data',part=>parts.push(part))
    req.on('end',async()=>{
      puts.push({path:req.url, body:Buffer.concat(parts).toString('utf8'),retry:req.headers['x-cos-sdk-retry'],length:req.headers['content-length']})
      if(req.url.endsWith('/no-response')) return
      if(req.url.endsWith('/late-success')) {
        responseHeld=true
        inProgress.resolve()
        await release.promise
      }
      if(req.url.endsWith('/denied') || req.url.endsWith('/unproven-denied')) {
        res.writeHead(403,{'content-type':'application/xml',...(req.url.endsWith('/denied')?{'x-cos-request-id':'fixture-denied'}:{})})
        res.end('<Error><Code>AccessDenied</Code><Message>fixture denial</Message><RequestId>fixture-denied</RequestId></Error>')
      } else {
        res.writeHead(200,{'etag':'"fixture"','x-cos-request-id':'fixture-success'})
        res.end()
      }
    })
  })
  await new Promise(r=>testServer.listen(0,'127.0.0.1',r))
  const location='127.0.0.1:'+testServer.address().port
  class LoopbackCos {
    constructor(options) {
      this.config=options
      this.client=new Cos({...options, Domain:location, Protocol:'http:', Timeout:options.Timeout?300:0})
    }
    putObject(args) {
      calls.push({ timeout:this.config.Timeout, isStream:typeof args.Body?.pipe==='function', acl:args.ACL })
      return this.client.putObject(args)
    }
  }
  const env={
    TENCENT_COS_SECRET_ID:'fixture-id',
    TENCENT_COS_SECRET_KEY:'fixture-key',
    TENCENT_COS_BUCKET:'fixture-1250000000',
    TENCENT_COS_REGION:'ap-guangzhou',
  }
  const storage=load('lib/live-photo-storage.ts',{
    'cos-nodejs-sdk-v5':LoopbackCos,
    '@/lib/tencent-cos':{readCosEnv:name=>env[name],deleteFromCos:()=>{}},
    '@/lib/live-photo-admission':gate,
  })
  // Accelerate only the original app timer. The real SDK is still bounded by
  // its native timeout after receiving the preserved 120,000 ms option.
  globalThis.setTimeout=(fn,ms,...args)=>actualSetTimeout(fn,ms===120000?25:ms,...args)
  const upload=name=>storage.uploadPrivateLivePhotoObject({key:'live-photo/fixture/'+name,body:Buffer.from('fixture private media'),contentType:'application/octet-stream'})
  let lateOutcome
  try {
    lateOutcome=gate.withLivePhotoAdmission(()=>upload('late-success')).then(value=>({value}),error=>({error}))
    await Promise.race([inProgress.promise,lateOutcome.then(result=>{if(!responseHeld)throw result.error??new Error('missing receipt')})])
    const token=await gate.freezeLivePhotoAdmission()
    await pause(70)
    const names=await readdir(dir)
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(token),false)
    assert.equal(names.filter(x=>x.startsWith('put-')).length,1)
    assert.equal(names.filter(x=>x.startsWith('active-')).length,1)
    release.resolve()
    assert.equal((await lateOutcome).value?.value,'live-photo/fixture/late-success')
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(token),true)
    await gate.resumeLivePhotoAdmission(token)

    await assert.rejects(gate.withLivePhotoAdmission(()=>upload('denied')), error=>error.code==='AccessDenied'&&error.statusCode===403)
    const denied=await gate.freezeLivePhotoAdmission()
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(denied),true)
    await gate.resumeLivePhotoAdmission(denied)

    await assert.rejects(gate.withLivePhotoAdmission(()=>upload('no-response')), error=>Boolean(error))
    await assert.rejects(gate.withLivePhotoAdmission(()=>upload('unproven-denied')), error=>error.code==='AccessDenied'&&error.statusCode===403)
    const uncertain=await gate.freezeLivePhotoAdmission()
    assert.equal(await gate.verifyLivePhotoAdmissionDrain(uncertain),false)
    const debts=(await readdir(dir)).filter(x=>x.startsWith('put-'))
    assert.equal(debts.length,2)
    const keys=debts.map(name=>JSON.parse(fs.readFileSync(join(dir,name),'utf8')).key).sort()
    assert.deepEqual(keys,['live-photo/fixture/no-response','live-photo/fixture/unproven-denied'])
    assert.equal(puts.filter(x=>x.path.endsWith('/no-response')).length,1)
    assert.ok(puts.every(x=>x.retry===undefined&&x.body==='fixture private media'&&x.length===String(Buffer.byteLength(x.body))))

    globalThis.setTimeout=actualSetTimeout
    delete process.env.LIVE_PHOTO_DEPLOY_GATE_DIR
    assert.equal(await upload('ordinary'),'live-photo/fixture/ordinary')
    assert.deepEqual(calls.slice(0,4),Array.from({length:4},()=>({timeout:120000,isStream:true,acl:'private'})))
    assert.deepEqual(calls[4],{timeout:undefined,isStream:false,acl:'private'})
  } finally { release.resolve(); await lateOutcome }
})
