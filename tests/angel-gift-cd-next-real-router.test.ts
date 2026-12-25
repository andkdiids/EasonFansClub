import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'

const fixtureFiles = [
  'components/music/MusicPlayerProvider.tsx', 'components/music/MusicMiniPlayer.tsx', 'components/music/MusicCover.tsx',
  'components/AngelGiftCdDeck.tsx', 'components/angelGiftCdDeck.module.css',
  'components/angel-gift-cd-audio.ts', 'lib/angel-gift-cd-mechanical-cue.ts',
  'lib/angel-gift-cd-player-bridge.ts', 'lib/angel-gift-audio-ownership.ts', 'lib/angel-gift-cd-preview.ts',
  'lib/angel-gift-cd-delivery.ts', 'lib/angel-gift-cd-origin.ts', 'lib/protected-audio.ts', 'lib/guess-song-storage.ts', 'lib/music-browser-playback.ts',
  'lib/utils/uuid.ts', 'lib/music-playback.ts', 'lib/image-variants.ts', 'lib/images.ts', 'lib/media-url.ts', 'types/music-cassette.ts',
]
const runner = `
const http = require('node:http')
const next = require('next')
let app, handle
const server = http.createServer((req,res)=>handle ? handle(req,res) : (res.writeHead(503),res.end()))
function stop(){
  server.closeAllConnections()
  server.close()
  Promise.resolve(app?.close?.()).finally(()=>process.exit(0))
}
process.on('message', value=>{if(value==='stop')stop()})
process.on('disconnect',stop)
server.listen(0,'127.0.0.1',async()=>{
  const port=server.address().port
  process.env.ECFC_CD_TEST_LOOPBACK='http://127.0.0.1:'+port
  try {
    app=next({dev:true,dir:__dirname,hostname:'127.0.0.1',port})
    await app.prepare()
    handle=app.getRequestHandler()
    process.send({port})
  } catch(error) { console.error(error); process.exit(1) }
})
`
const layout = `
import { cookies } from 'next/headers'
import { FixturePlayer } from './FixturePlayer'
export const dynamic='force-dynamic'
export default async function Layout({children}:{children:React.ReactNode}){
  const group=(await cookies()).get('cd-fixture-scope')?.value==='group-b'?'group-b':'group-a'
  const scope={viewerId:'synthetic-viewer',containerId:group,generation:group==='group-a'?'1':'2'}
  return <html lang='en'><body><FixturePlayer key={group+scope.generation} scope={scope}>{children}</FixturePlayer></body></html>
}
`

async function put(root:string, name:string, body:string){
  const p=path.join(root,name)
  await mkdir(path.dirname(p),{recursive:true})
  await writeFile(p,body)
}
async function removeScratch(root:string, scratch:string, modules:string){
  const resolved=await realpath(scratch)
  assert.ok(path.relative(root,resolved).startsWith('.ecfc-cd-next-qa-'))
  assert.equal(path.dirname(resolved),root)
  const link=await lstat(modules).catch(()=>null)
  if(link){
    assert.ok(link.isSymbolicLink(),'never recursively remove a dependency directory')
    if(process.platform==='win32')await rmdir(modules)
    else await rm(modules)
  }
  await rm(resolved,{recursive:true,force:true})
}
function fixtureEnvironment(){
  const allow=/^(path|pathext|systemroot|systemdrive|comspec|windir|temp|tmp|localappdata|appdata|userprofile|home)$/i
  return {...Object.fromEntries(Object.entries(process.env).filter(([key])=>allow.test(key))),
    NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'development' as const}
}
type Proof={scope:string;path:string;owner:string;paused:boolean;elapsed:number;assigned:boolean;sameElement:boolean}

test('real Next App Router fixture: CD ownership persists across Link then invalidates on keyed session refresh', {
  skip:process.env.ANGEL_GIFT_CD_NEXT_QA!=='1',
  timeout:180_000,
},async t=>{
  const root=await realpath(process.cwd())
  const dependencyRoot=await realpath(path.join(root,'node_modules'))
  // Keep the isolated Next app on the same volume as its dependencies on Windows.
  const scratchRoot=process.platform==='win32' ? path.dirname(dependencyRoot) : root
  const scratch=await mkdtemp(path.join(scratchRoot,'.ecfc-cd-next-qa-'))
  const dependencies=path.join(scratch,'node_modules')
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined
  let child:ReturnType<typeof fork>|undefined
  let buildLog=''
  try{
    await symlink(dependencyRoot,dependencies,process.platform==='win32'?'junction':'dir')
    for(const name of fixtureFiles){
      await mkdir(path.dirname(path.join(scratch,name)),{recursive:true})
      await cp(path.join(root,name),path.join(scratch,name))
    }
    await Promise.all([
      put(scratch,'package.json','{"private":true,"name":"ecfc-loopback-cd-qa"}'),
      put(scratch,'tsconfig.json',JSON.stringify({compilerOptions:{baseUrl:'.',paths:{'@/*':['./*']},jsx:'preserve'}})),
      put(scratch,'qa-server.cjs',runner),
      put(scratch,'app/layout.tsx',layout),
      put(scratch,'app/FixturePlayer.tsx',await readFile(path.join(root,'tests/fixtures/angel-gift-cd-next-client.fixture'),'utf8')),
      put(scratch,'lib/fixture-cd-source.ts',await readFile(path.join(root,'tests/fixtures/angel-gift-cd-next-storage.fixture'),'utf8')),
      put(scratch,'app/angel-gift/page.tsx',"export default function Page(){return <h1 id='gift-page'>Gift fixture</h1>}"),
      put(scratch,'app/easmusic/page.tsx',"export default function Page(){return <h1 id='music-page'>Music fixture</h1>}"),
      put(scratch,'app/api/auth/me/route.ts',"export function GET(){return Response.json({user:null})}"),
      put(scratch,'app/api/angel-gift/cd-preview/route.ts',"import { serve } from '@/lib/fixture-cd-source'; export function POST(req:Request){return serve(req)}"),
      put(scratch,'app/api/angel-gift/cd-preview/[clipId]/audio/route.ts',
        "import { serve } from '@/lib/fixture-cd-source'; async function handle(req:Request,{params}:{params:Promise<{clipId:string}>}){return serve(req,(await params).clipId)}; export const GET=handle; export const HEAD=handle"),
    ])
    child=fork(path.join(scratch,'qa-server.cjs'),[],{cwd:scratch,env:fixtureEnvironment(),execArgv:[],stdio:['ignore','pipe','pipe','ipc']})
    for(const output of [child.stdout,child.stderr])output?.on('data',data=>{buildLog=(buildLog+String(data)).slice(-12000)})
    const port=await new Promise<number>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Next fixture startup timeout')),90_000)
      const failed=()=>{clearTimeout(timer);reject(new Error('Next fixture exited before ready'))}
      child!.once('exit',failed)
      child!.once('error',failed)
      child!.once('message',message=>{
        clearTimeout(timer)
        child!.off('exit',failed);child!.off('error',failed)
        const p=(message as {port?:number}).port
        if(p)resolve(p)
        else reject(new Error('No loopback port'))
      })
    })
    const address='http://127.0.0.1:'+port
    // Emulate Nginx's exact host/proto on real Next custom listener. This
    // reaches the same production origin adapter without any external call.
    const proxyCall=(pathname:string,headers:Record<string,string>,method='GET')=>new Promise<{status:number;body:Buffer}>((resolve,reject)=>{
      const body=method==='POST'?JSON.stringify({campaignId:'synthetic-campaign',prizeId:'public-prize'}):undefined
      const req=httpRequest({hostname:'127.0.0.1',port,path:pathname,method,headers:{...headers,...(body?{'content-length':Buffer.byteLength(body)}:{})}},res=>{
        const chunks:Buffer[]=[];res.on('data',v=>chunks.push(Buffer.from(v)));res.on('end',()=>resolve({status:res.statusCode??0,body:Buffer.concat(chunks)}))
      });req.on('error',reject);req.end(body)
    })
    for(const host of ['ecfc.fans','www.ecfc.fans']){
      const headers={host,'x-forwarded-host':host,'x-forwarded-proto':'https',origin:'https://'+host,'sec-fetch-site':'same-origin',cookie:'cd-fixture-scope=group-a','content-type':'application/json'}
      const viaProxy=await proxyCall('/api/angel-gift/cd-preview',headers,'POST')
      assert.equal(viaProxy.status,200,'actual Next proxy '+host+': '+viaProxy.body.toString())
      const range=await proxyCall('/api/angel-gift/cd-preview/synthetic/audio?revision=immutable',{...headers,range:'bytes=0-43'})
      assert.equal(range.status,206);assert.equal(range.body.subarray(0,4).toString(),'RIFF')
      const cross=await proxyCall('/api/angel-gift/cd-preview',{...headers,origin:'https://other.example'},'POST')
      assert.equal(cross.status,404)
    }
    t.diagnostic('Real production-shaped Next ingress preflight + WAV Range passed on both exact public hosts; cross-origin denied.')
    browser=await chromium.launch({args:['--mute-audio']})
    const context=await browser.newContext({viewport:{width:1280,height:800}})
    await context.addCookies([{name:'cd-fixture-scope',value:'group-a',url:address}])
    const requests:string[]=[]
    await context.route('**/*',route=>{
      const url=route.request().url()
      requests.push(url)
      return new URL(url).origin===address?route.continue():route.abort()
    })
    await context.addInitScript(()=>{
      const events: {kind:string;at:number;position?:number;delay?:number}[]=[]
      Object.assign(window,{cdCueProof:events})
      const start=AudioBufferSourceNode.prototype.start
      const stop=AudioBufferSourceNode.prototype.stop
      AudioBufferSourceNode.prototype.start=function(when=0,offset=0,duration?:number) {
        if (Math.abs((this.buffer?.duration??0)-2.05)<.002)
          events.push({kind:'cue-start',at:performance.now()})
        return duration===undefined ? start.call(this,when,offset) : start.call(this,when,offset,duration)
      }
      AudioBufferSourceNode.prototype.stop=function(when=0) {
        if (Math.abs((this.buffer?.duration??0)-2.05)<.002)
          events.push({kind:'cue-stop',at:performance.now(),delay:when-this.context.currentTime})
        return stop.call(this,when)
      }
    })
    const page=await context.newPage()
    page.setDefaultTimeout(35_000)
    const errors:string[]=[]
    page.on('pageerror',error=>errors.push(error.message))
    const proof=()=>page.evaluate(()=>(window as unknown as {cdProof:()=>Proof}).cdProof())
    const mediaPath='/api/angel-gift/cd-preview/synthetic/audio?revision=immutable'
    await page.goto(address+'/angel-gift',{waitUntil:'domcontentloaded'})
    await page.locator('#gift-page').waitFor()
    await page.waitForFunction(()=>typeof (window as unknown as {cdProof?:unknown}).cdProof==='function')
    const authorizedHead=await context.request.head(address+mediaPath)
    assert.equal(authorizedHead.status(),200,await authorizedHead.text())
    assert.equal(authorizedHead.headers()['content-type'],'audio/wav')
    // Compile the other page before measuring native audio time.
    await page.getByRole('link',{name:'EasMUSIC'}).click()
    await page.locator('#music-page').waitFor()
    await page.getByRole('link',{name:'Gift'}).click()
    await page.locator('#gift-page').waitFor()
    const sent=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/angel-gift/cd-preview')
    await page.locator('#fixture-insert').click()
    const prepared=await sent
    assert.equal(prepared.status(),200)
    await page.waitForFunction(()=>{
      const state=(window as unknown as {cdProof:()=>Proof}).cdProof().owner
      return state==='playing'||state==='blocked'
    })
    if((await proof()).owner==='blocked')await page.getByRole('button',{name:'播放唱片'}).click()
    await page.waitForFunction(()=>{
      const value=(window as unknown as {cdProof:()=>Proof}).cdProof()
      return value.owner==='playing' && value.elapsed>.08
    })
    const cueEvents=()=>page.evaluate(()=>(window as unknown as {cdCueProof:{kind:string;at:number;position?:number;delay?:number}[]}).cdCueProof)
    await page.waitForFunction(()=> (window as unknown as {cdCueProof:{kind:string}[]}).cdCueProof.some(event=>event.kind==='cue-stop'))
    const trace=await cueEvents()
    assert.deepEqual(trace.map(event=>event.kind),['cue-start','media-playing','cue-stop'])
    assert.ok(trace[0].at<trace[1].at,'the mechanical loading sound starts before audio')
    assert.ok((trace[1].position??Infinity)<.2,'mechanical sound does not consume the preview clock')
    assert.ok((trace[2].delay??Infinity)<=.05,'cue fades within 50ms of real playback')
    const before=await proof()
    assert.equal(before.sameElement,true)
    assert.equal(before.scope,'group-a:1')
    await page.evaluate(()=>{(window as unknown as {nextDocumentMark?:string}).nextDocumentMark='preserved'})
    await page.getByRole('link',{name:'EasMUSIC'}).click()
    await page.locator('#music-page').waitFor()
    const after=await proof()
    assert.equal(after.path,'/easmusic')
    assert.equal(after.sameElement,true)
    assert.equal(after.paused,false)
    assert.ok(after.elapsed>=before.elapsed)
    assert.equal(await page.evaluate(()=>(window as unknown as {nextDocumentMark?:string}).nextDocumentMark),'preserved')
    await context.addCookies([{name:'cd-fixture-scope',value:'group-b',url:address}])
    assert.equal((await context.request.head(address+mediaPath)).status(),404)
    await page.locator('#fixture-reauthorize').click()
    await page.getByText('group-b:2',{exact:true}).waitFor()
    await page.waitForFunction(()=>{
      const p=window as unknown as {cdProof:()=>Proof;departedAudio?:HTMLAudioElement}
      return p.cdProof().scope==='group-b:2'&&p.departedAudio?.paused===true&&!p.departedAudio?.hasAttribute('src')
    })
    const invalidated=await proof()
    assert.equal(invalidated.owner,'empty')
    assert.equal(invalidated.sameElement,false)
    assert.equal(invalidated.assigned,false)
    assert.equal(await page.evaluate(()=>(window as unknown as {nextDocumentMark?:string}).nextDocumentMark),'preserved')
    assert.equal(errors.length,0,errors.join('\n'))
    assert.ok(requests.every(url=>new URL(url).origin===address))
    t.diagnostic('Real Next Link/RSC navigation preserved native CD transport; same-UID group+generation refresh detached old src and reset owner. No production layout/session was used.')
    await context.close()
  } catch(error) {
    throw new Error(error instanceof Error ? error.message+'\nFixture Next log:\n'+buildLog : buildLog,{cause:error})
  } finally {
    await browser?.close()
    if(child&&child.exitCode===null){
      const running=child
      const exit=new Promise<void>(resolve=>running.once('exit',()=>resolve()))
      if(running.connected)running.send('stop')
      else running.kill()
      const timeout=setTimeout(()=>{if(running.exitCode===null)running.kill()},4000)
      await exit
      clearTimeout(timeout)
    }
    await removeScratch(scratchRoot,scratch,dependencies)
  }
})