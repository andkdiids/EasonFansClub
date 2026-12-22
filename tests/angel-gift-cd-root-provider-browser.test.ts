import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium } from 'playwright'
import { cdDeliveryFixture, syntheticWave } from './fixtures/angel-gift-cd-loopback'

const require = createRequire(import.meta.url)
const entry = `
  import { useCallback, useEffect, useRef, useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import AngelGiftCdDeck, { useCdDeckTray } from './components/AngelGiftCdDeck'
  import { MusicPlayerProvider, useMusicPlayer } from './components/music/MusicPlayerProvider'
  import { createCdPlayerBridge } from './lib/angel-gift-cd-player-bridge'

  const guarded = __GUARDED_FIXTURE__
  let exclusive = null
  const observer = {
    owns: audio=>exclusive?.audio===audio,
    onEvent: (audio,event)=>{
      if (['playing','pause','ended','error'].includes(event)) exclusive?.bridge.onMediaEvent(audio,event)
    },
  }
  const legacy = ['a','b'].map(id=>({id:'fixture-'+id,title:'Synthetic legacy '+id,artist:'Fixture',previewDuration:8,
    previewUrl:'/fixture-legacy-'+id+'.wav',canAnalyzeAudio:true}))
  function Child() {
    const player = useMusicPlayer()
    const tray = useCdDeckTray(true,false)
    const [route,setRoute] = useState('gift')
    const [cd,setCd] = useState({serial:null,state:'empty'})
    const [ready,setReady] = useState(null)
    const [expanded,setExpanded] = useState(true)
    const state = useRef(null)
    const host = useRef(null)
    state.current = player
    if (!host.current) {
      host.current = createCdPlayerBridge({
        audio:()=>state.current.audioRef.current, origin:()=>location.origin, now:()=>1000,
        resolve:async ({campaignId,prizeId},signal)=>{
          const r=await fetch('/api/angel-gift/cd-preview',{method:'POST',headers:{'content-type':'application/json'},
            cache:'no-store',body:JSON.stringify({campaignId,prizeId}),signal})
          return r.ok ? (await r.json()).preview : null
        },
        beforeMediaChange:lease=>{ exclusive=lease.kind==='cd' ? { audio:state.current.audioRef.current, bridge:host.current } : null }, change:setCd,
      })
      host.current.syncIdentity({viewerId:'viewer-a',containerId:'fixture-group',generation:'1'})
    }
    const bridge = host.current
    const events = useRef([])
    const original = useRef(null)
    useEffect(()=>{
      let audio = null
      const record = event=>{
        const cd = guarded ? observer.owns(audio) : bridge.onMediaEvent(audio,event.type)
        events.current.push({kind:event.type,cd,source:audio.currentSrc,track:state.current.track?.id})
      }
      const eventTypes=['playing','pause','ended','error']
      const frame=requestAnimationFrame(()=>{
        audio = state.current.audioRef.current
        if (!audio) return
        original.current = audio
        eventTypes.forEach(type=>audio.addEventListener(type,record))
      })
      return ()=>{
        cancelAnimationFrame(frame)
        eventTypes.forEach(type=>audio?.removeEventListener(type,record))
        bridge.invalidateIdentity()
      }
    },[bridge])
    const cdSelection = tray.tray
    useEffect(()=>{
      if (!cdSelection) return
      const serial=cdSelection.serial
      let current=true
      void bridge.preflight({serial,campaignId:'campaign-fixture',prizeId:cdSelection.disc}).then(
        confirmed=>{if(current&&confirmed)setReady(serial)}
      )
      return ()=>{current=false}
    },[bridge,cdSelection?.serial])
    const cueRef=useRef(null)
    cueRef.current=serial=>{
      const rotor=document.querySelector('[data-tray-disc] [data-spinning]')
      events.current.push({kind:'mechanical',phase:cdSelection?.phase,matrix:rotor&&getComputedStyle(rotor).transform})
      void bridge.commitCdAfterSeatedAndSpinning(serial)
    }
    const cue=useCallback(serial=>cueRef.current(serial),[])
    window.checkRootAudio=()=>{
      const audio=state.current.audioRef.current
      return {sameElement:audio===original.current,paused:audio?.paused,source:audio?.currentSrc,time:audio?.currentTime,events:events.current,
        providerTrack:state.current.track?.id,providerPlaying:state.current.playing,cd:bridge.activeSnapshot()}
    }
    return <>
      <button id='legacy' onClick={()=>void player.playTrack(legacy[0],legacy)}>Play legacy A</button>
      <button id='takeover' onClick={()=>{ const stage=bridge.beginEasMusic(); if(stage&&bridge.commitEasMusic(stage)) void player.playTrack(legacy[1],legacy) }}>Explicit legacy B takeover</button>
      <button id='insert' onClick={()=>tray.load('prize-fixture')}>Insert synthetic CD</button>
      <button id='nav' onClick={()=>{history.pushState({},'','/fixture-other');window.dispatchEvent(new Event('fixture-route'));setRoute('other')}}>Navigate internally</button>
      <output id='route'>{route}</output>
      <output id='legacy-track'>{player.track?.id}</output>
      <output id='cd-status'>{cd.state}</output>
      <AngelGiftCdDeck expanded={expanded} onExpandedChange={setExpanded}
        tray={cdSelection?{serial:cdSelection.serial,title:'Synthetic',phase:cdSelection.phase,from:cdSelection.from,
          face:<svg viewBox='0 0 100 100'><circle cx='50' cy='50' r='45' fill='#926e52'/></svg>}:undefined}
        playback={cdSelection&&ready===cdSelection.serial?{serial:ready,title:'Synthetic',autoplay:true,
          state:cd.state==='playing'?'playing':'ready',requestPlay:cue,requestPause:serial=>bridge.pause(serial)}:undefined}
        onEject={()=>{if(cdSelection)bridge.eject(cdSelection.serial);tray.eject()}} />
    </>
  }
  createRoot(document.querySelector('main')).render(<MusicPlayerProvider ownedMediaObserver={guarded?observer:undefined}><Child /></MusicPlayerProvider>)
`

type BuildSetup = {
  onResolve(options: { filter: RegExp }, resolve: (args: { path: string }) => { path: string; namespace: string }): void
  onLoad(options: { filter: RegExp; namespace: string },
    load: (args: { path: string }) => { contents: string; loader: string; resolveDir: string }): void
}
type RootProbe = {
  sameElement: boolean; paused: boolean; source: string; time: number; providerTrack: string; providerPlaying: boolean;
  cd: { state: string }; events: Array<{ kind: string; phase?: string; matrix?: string; cd?: boolean; source?: string }>;
}

for (const guarded of [false, true]) test(guarded ? 'actual root player: explicit media observer prevents CD queue advance' : 'actual root player characterization: bare CD bridge cannot own the existing queue or media events', {
  skip: process.env.ANGEL_GIFT_CD_ROOT_BROWSER !== '1',
  timeout: 45_000,
}, async (t) => {
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{outputFiles: {path: string; text: string}[]}>
  }
  const built = await esbuild.build({ stdin: { contents: entry.replace('__GUARDED_FIXTURE__',String(guarded)), loader: 'tsx', resolveDir: process.cwd() },
    outdir: 'cd-root-fixture', write: false, bundle: true, jsx: 'automatic', platform: 'browser',
    loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-next-runtime', setup(build: BuildSetup) {
      build.onResolve({filter:/^next\/(image|navigation)$/}, args=>({path:args.path,namespace:'next-fixture'}))
      build.onLoad({filter:/.*/,namespace:'next-fixture'}, args=>({
        contents: args.path === 'next/navigation' ?
          'import { useSyncExternalStore } from "react"; const sub = change=>{window.addEventListener("fixture-route",change);return ()=>window.removeEventListener("fixture-route",change)}; export const usePathname = ()=>useSyncExternalStore(sub,()=>location.pathname);'
          : 'export default function Image(){return null}',
        loader:'js', resolveDir:process.cwd(),
      }))
    } }],
  })
  const sound = { a: syntheticWave(8000, 450), b: syntheticWave(8000, 620) }
  const fixture = await cdDeliveryFixture(t, { durationMs: 2000, staticResponse(request) {
    const path = new URL(request.url).pathname
    const legacy = /^\/fixture-legacy-(a|b)\.wav$/.exec(path)
    if (legacy) return new Response(new Uint8Array(sound[legacy[1] as keyof typeof sound]), {
      headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' },
    })
    if (path === '/api/auth/me') return new Response('{"user":null}', { headers: { 'Content-Type': 'application/json' } })
    const asset = built.outputFiles.find(item => '/' + item.path.split(/[\\/]/).at(-1) === path)
    if (asset) return new Response(asset.text, { headers: { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'application/javascript' } })
    if (path !== '/') return undefined
    const js = built.outputFiles.find(item => item.path.endsWith('.js'))!.path.split(/[\\/]/).at(-1)
    const css = built.outputFiles.find(item => item.path.endsWith('.css'))!.path.split(/[\\/]/).at(-1)
    return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/'+css+'"><main></main><script src="/'+js+'" defer></script>', {
      headers: { 'Content-Type': 'text/html' },
    })
  } })
  const address = fixture.url('/')
  const browser = await chromium.launch({ args:['--mute-audio'] })
  try {
    const context = await browser.newContext({viewport:{width:1280,height:800}})
    await context.addCookies([{name:'fixture-user',value:'viewer-a',url:address}])
    await context.route('**/*',route=>new URL(route.request().url()).origin === new URL(address).origin ? route.continue() : route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors:string[] = []
    page.on('pageerror',err=>errors.push(err.message))
    const proof = () => page.evaluate(()=>(window as unknown as {checkRootAudio:()=>RootProbe}).checkRootAudio())
    await page.goto(address)
    await page.locator('#legacy').click()
    await page.waitForFunction(()=>{const s=(window as unknown as {checkRootAudio:()=>RootProbe}).checkRootAudio();return s.providerPlaying&&s.time>.08})
    const before = await proof()
    assert.equal(before.providerTrack,'fixture-a')
    assert.equal(before.sameElement,true)
    await page.locator('#nav').click()
    assert.equal(await page.locator('#route').innerText(),'other')
    const afterRoute=await proof()
    assert.equal(afterRoute.sameElement,true)
    assert.equal(afterRoute.paused,false)
    assert.ok(afterRoute.time>=before.time)
    await page.locator('#insert').click()
    await page.waitForFunction(()=>{const s=(window as unknown as {checkRootAudio:()=>RootProbe}).checkRootAudio();return s.cd.state==='playing'})
    const overlappingMetadata=await proof()
    const cue=overlappingMetadata.events.find(e=>e.kind==='mechanical')
    assert.equal(cue?.phase,'seated')
    assert.ok(cue?.matrix&&cue.matrix!=='none'&&cue.matrix!=='matrix(1, 0, 0, 1, 0, 0)')
    assert.equal(overlappingMetadata.sameElement,true)
    assert.match(overlappingMetadata.source,/\/api\/angel-gift\/cd-preview\//)
    // Deliberately pin the existing seam, not a passing integration: legacy
    // listeners still read the CD's real native events as their own track.
    assert.equal(overlappingMetadata.providerTrack,'fixture-a')
    if (guarded) {
      await page.waitForFunction(()=>{const s=(window as unknown as {checkRootAudio:()=>RootProbe}).checkRootAudio();return s.cd.state==='ended'})
      const ended=await proof()
      assert.ok(ended.events.some(e=>e.kind==='ended'&&e.cd))
      assert.match(ended.source,/\/api\/angel-gift\/cd-preview\//)
      assert.equal(ended.paused,true)
      assert.equal(ended.events.some(e=>e.kind==='playing'&&e.source?.endsWith('/fixture-legacy-b.wav')),false)
      await page.locator('#takeover').click()
    }
    await page.waitForFunction(()=>{const s=(window as unknown as {checkRootAudio:()=>RootProbe}).checkRootAudio();return s.source.endsWith('/fixture-legacy-b.wav')&&!s.paused})
    const after=await proof()
    assert.ok(after.events.some(e=>e.kind==='ended'&&e.cd))
    assert.equal(after.sameElement,true)
    assert.equal(after.providerTrack,'fixture-b')
    assert.equal(errors.length,0,errors.join('\n'))
    t.diagnostic(guarded ? 'Fixture observer swallowed CD ended; explicit queue handoff needed and retained the same element.'
      : 'Characterized expected unintegrated ownership leak: CD end advances real legacy A→B queue; not release acceptance.')
    await context.close()
  } finally { await browser.close() }
})