import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { cdDeliveryFixture, endpoint, syntheticWave } from './fixtures/angel-gift-cd-loopback'

const localRequire = createRequire(import.meta.url)

const app = `
  import { useCallback, useEffect, useRef, useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import AngelGiftCdDeck, { useCdDeckTray } from './components/AngelGiftCdDeck'
  import { useAngelGiftCdDrag } from './components/useAngelGiftCdDrag'
  import { createCdPlayerBridge } from './lib/angel-gift-cd-player-bridge'

  const tone = new Audio()
  const nativePlay = tone.play.bind(tone)
  let rejectsNext = true
  const events = []
  let preflights = 0
  tone.play = () => {
    events.push({kind:'play-call', trusted: navigator.userActivation?.isActive ?? null, time: tone.currentTime})
    if (rejectsNext) {
      rejectsNext = false
      return Promise.reject(new DOMException('Fixture autoplay rejection', 'NotAllowedError'))
    }
    return nativePlay()
  }
  let analyser
  let audioContext
  const bins = new Uint8Array(64)
  function enableAnalyzer() {
    if (!audioContext) {
      audioContext = new AudioContext()
      analyser = audioContext.createAnalyser()
      analyser.fftSize = 128
      const silence = audioContext.createGain()
      silence.gain.value = 0
      audioContext.createMediaElementSource(tone).connect(analyser)
      analyser.connect(silence)
      silence.connect(audioContext.destination)
    }
    return audioContext.resume()
  }
  document.addEventListener('click', event=>{
    if(event.target.closest?.('button')?.getAttribute('aria-label')==='播放唱片') events.push({kind:'trusted-retry',trusted:event.isTrusted})
  },true)
  window.fixtureProof = {events, get time(){return tone.currentTime}, get paused(){return tone.paused},
    get source(){return tone.currentSrc}, get sourceAssigned(){return tone.hasAttribute('src')}, get preflights(){return preflights}}

  function Fixture() {
    const [snapshot, setSnapshot] = useState({state:'empty',serial:null})
    const [readySerial, setReadySerial] = useState(null)
    const [levels, setLevels] = useState([])
    const [expanded, setExpanded] = useState(false)
    const [route, setRoute] = useState('gift')
    const target = useRef(null)
    const previous = useRef(null)
    const bridge = useRef(null)
    if (!bridge.current) {
      bridge.current = createCdPlayerBridge({
        audio:()=>tone, origin:()=>location.origin, now:()=>1000,
        resolve: async ({campaignId,prizeId},signal)=>{
          preflights++
          const r=await fetch('/api/angel-gift/cd-preview',{method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({campaignId,prizeId}),signal,cache:'no-store'})
          events.push({kind:'preflight-http',code:r.status})
          if (!r.ok) return null
          return (await r.json()).preview
        },
        beforeMediaChange: lease=>events.push({kind:'owner:'+lease.kind}),
        change: setSnapshot,
      })
      bridge.current.syncIdentity({viewerId:'viewer-a',containerId:'fixture-group',generation:'1'})
    }
    const driver = bridge.current
    const transport = useCdDeckTray(true,false)
    const tray = transport.tray
    const gesture = useAngelGiftCdDrag({target,onArm:()=>setExpanded(true),onDrop:(disc,point)=>transport.load(disc,point)})
    useEffect(()=>{
      const listen = event=>{
        const cd = driver.onMediaEvent(tone,event.type)
        events.push({kind:event.type, cd, time:tone.currentTime, error:tone.error?.code})
      }
      const types = ['playing','pause','ended','error']
      types.forEach(type=>tone.addEventListener(type,listen))
      return ()=>{types.forEach(type=>tone.removeEventListener(type,listen));driver.invalidateIdentity()}
    },[driver])
    useEffect(()=>{
      if (tray?.phase!=='loading') return
      let owned=true
      void driver.preflight({serial:tray.serial,campaignId:'campaign-fixture',prizeId:tray.disc}).then(ok=>{
        events.push({kind:'preflight-result',serial:tray.serial,owned,ok})
        if (owned && ok) setReadySerial(tray.serial)
      })
      // Physical seating does not replace this selection; stale async
      // completions are checked by the driver and by current serial below.
      return ()=>{owned=false}
    },[driver,tray?.serial])
    useEffect(()=>{
      if (snapshot.state!=='playing' || !expanded) {setLevels([]);return}
      let frame=0
      const sample=()=>{
        if (analyser && driver.canSampleLevels(!document.hidden && expanded)) {
          analyser.getByteFrequencyData(bins)
          setLevels(Array.from({length:5},(_,i)=> Math.max(...bins.slice(i*12,i*12+12))/255))
        } else setLevels([])
        frame=requestAnimationFrame(sample)
      }
      frame=requestAnimationFrame(sample)
      return ()=>cancelAnimationFrame(frame)
    },[driver,expanded,snapshot.state])
    const current = tray && snapshot.serial===tray.serial
    const authorized = tray && (readySerial===tray.serial || current)
    const state = current && snapshot.state==='playing' ? 'playing'
      : current && ['blocked','paused','ended','error','starting'].includes(snapshot.state) ? 'paused' : 'ready'
    const playIntent = useRef(null)
    playIntent.current = serial=>{
      if (current && ['blocked','paused'].includes(snapshot.state)) {void driver.resume(serial);return}
      const rotor=document.querySelector('[data-tray-disc] [data-spinning]')
      events.push({ kind:'cue', serial, phase:tray?.phase, matrix:rotor && getComputedStyle(rotor).transform })
      void driver.commitCdAfterSeatedAndSpinning(serial)
    }
    const stablePlay = useCallback(serial=>playIntent.current(serial),[])
    return <>
      <button id='enable' onClick={()=>void enableAnalyzer()}>Enable muted test analyzer</button>
      <button id='source' onPointerDown={event=>gesture.begin(event,'prize-fixture')} onClickCapture={gesture.preventDragClick}>Synthetic disc</button>
      <button id='replace' onClick={()=>{previous.current=tray?.serial;transport.load('prize-fixture')}}>Replace test disc</button>
      <button id='stale' onClick={()=>{events.push({kind:'stale-pause',accepted:driver.pause(previous.current)})}}>Previous disc control</button>
      <button id='navigate' onClick={()=>{history.pushState({},'','/fixture-other');setRoute('other')}}>Internal navigation</button>
      <button id='takeover' onClick={()=>{
        const stage=driver.beginEasMusic()
        if (stage && driver.commitEasMusic(stage)) {
          tone.src='/fixture-ordinary.wav';tone.load();void tone.play()
        }
      }}>Play separate synthetic source</button>
      <button id='identity' onClick={()=>{driver.invalidateIdentity();transport.reset();setReadySerial(null)}}>Invalidate test identity</button>
      <output id='status'>{snapshot.state}</output><output id='route'>{route}</output>
      {gesture.drag && <div ref={gesture.ghost} style={{position:'fixed',left:0,top:0,pointerEvents:'none'}}>Moving</div>}
      <AngelGiftCdDeck expanded={expanded} onExpandedChange={setExpanded} dropTargetRef={target}
        dropState={gesture.drag ? gesture.drag.over ? 'over' : 'armed' : 'idle'}
        tray={tray ? {serial:tray.serial,phase:tray.phase,from:tray.from,title:'Synthetic disc',
          face:<svg viewBox='0 0 100 100'><circle cx='50' cy='50' r='45' fill='#926e52'/></svg>} : undefined}
        playback={authorized ? {serial:tray.serial,title:current?snapshot.title:'Generated tone',autoplay:true,state,levels,
          requestPlay:stablePlay,requestPause:serial=>driver.pause(serial)} : undefined}
        onEject={()=>{if(tray){driver.cancelPending(tray.serial);driver.eject(tray.serial)};transport.eject()}} />
    </>
  }
  createRoot(document.querySelector('main')).render(<Fixture />)
`

for (const name of ['chromium', 'chromium-phone', 'webkit'] as const) {
  test('real ' + name + ' simulated device: seated deck, actual synthesized signal, retry and shared element', {
    skip: process.env.ANGEL_GIFT_CD_AUDIO_BROWSER !== '1' || (name === 'webkit' && process.env.ANGEL_GIFT_CD_AUDIO_WEBKIT !== '1'),
    timeout: 60_000,
  }, async (t) => {
    const esbuild = createRequire(localRequire.resolve('tsx/package.json'))('esbuild') as {
      build(options: Record<string, unknown>): Promise<{ outputFiles: { path: string; text: string }[] }>
    }
    const assets = await esbuild.build({ stdin: { contents: app, loader: 'tsx', resolveDir: process.cwd() },
      outdir: 'cd-media-fixture', write: false, bundle: true, jsx: 'automatic', platform: 'browser',
      loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' } })
    const ordinary = syntheticWave(9000, 470)
    const fixture = await cdDeliveryFixture(t, { durationMs: 9000, staticResponse(request) {
      const path = new URL(request.url).pathname
      if (path === '/fixture-ordinary.wav') return new Response(new Uint8Array(ordinary), {
        headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Content-Length': String(ordinary.length) },
      })
      const asset = assets.outputFiles.find(item => '/' + item.path.split(/[\\/]/).at(-1) === path)
      if (asset) return new Response(asset.text, { headers: { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'application/javascript' } })
      if (path !== '/') return undefined
      const css = assets.outputFiles.find(item => item.path.endsWith('.css'))!.path.split(/[\\/]/).at(-1)
      const js = assets.outputFiles.find(item => item.path.endsWith('.js'))!.path.split(/[\\/]/).at(-1)
      return new Response('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/' + css +
        '"><style>:root{font-family:system-ui;--mobile-bottom-nav-total:58px}main{min-height:100vh}</style><main></main><script src="/' + js + '" defer></script>', {
        headers: { 'Content-Type': 'text/html' },
      })
    } })
    const address = fixture.url('/')
    const browser = await (name === 'webkit' ? webkit : chromium).launch()
    try {
      const context = await browser.newContext(name !== 'chromium' ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 800 } })
      await context.addCookies([{ name: 'fixture-user', value: 'viewer-a', url: address }])
      const requests: string[] = []
      await context.route('**/*', route => {
        requests.push(route.request().url())
        return new URL(route.request().url()).origin === new URL(address).origin ? route.continue() : route.abort()
      })
      const page = await context.newPage()
      page.setDefaultTimeout(6500)
      const errors: string[] = []
      page.on('console', msg=>{ if(msg.type()==='error') errors.push(msg.text()) })
      page.on('pageerror', err => errors.push(err.message))
      const proof = () => page.evaluate(() => (window as unknown as { fixtureProof: {
        events: Array<{kind: string; phase?: string; matrix?: string; trusted?: boolean; time?: number; cd?: boolean; accepted?: boolean}>;
        preflights: number; time: number; paused: boolean; source: string; sourceAssigned: boolean;
      } }).fixtureProof).then(x => ({ ...x }))
      const navigation = await page.goto(address)
      assert.equal(navigation?.status(), 200, JSON.stringify({ url:navigation?.url(), address, requests, body: (await navigation?.text())?.slice(0,300) }))
      await page.locator('#enable').waitFor().catch(async () => { throw new Error(JSON.stringify({requests, errors, snippet:(await page.content()).slice(0, 500)})) })
      if (name === 'webkit') {
        const capabilities = await page.evaluate(() => ({ analyzer: typeof AudioContext === 'function', wav: new Audio().canPlayType('audio/wav') }))
        if (!capabilities.analyzer || !capabilities.wav) { t.skip('Installed Windows WebKit lacks required native audio/analyser support: ' + JSON.stringify(capabilities)); return }
      }
      await page.locator('#enable').click()
      const open = page.locator('[data-cd-deck] button[aria-expanded]')
      await open.click()
      const source = (await page.locator('#source').boundingBox())!
      const well = (await page.locator('[data-cd-well]').boundingBox())!
      const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 }
      const target = { x: well.x + well.width / 2, y: well.y + well.height / 2 }
      if (name === 'chromium-phone') {
        const touch = await context.newCDPSession(page)
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
        await page.locator('[data-drop-state="armed"]').waitFor()
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [target] })
        await page.locator('[data-drop-state="over"]').waitFor()
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await touch.detach()
      } else {
        await page.mouse.move(start.x, start.y)
        await page.mouse.down()
        await page.mouse.move(target.x, target.y, { steps: 12 })
        await page.locator('[data-drop-state="over"]').waitFor()
        await page.mouse.up()
      }
      await page.locator('[data-transport="loading"]').waitFor()
      assert.equal((await proof()).events.some(e => e.kind === 'play-call'), false)
      await page.locator('#status').getByText('blocked', { exact: true }).waitFor().catch(async err=>{throw new Error(JSON.stringify({proof:await proof(),errors,requests,status:await page.locator('#status').innerText(),deck:await page.locator('[data-cd-deck]').evaluate(x=>({expanded:x.getAttribute('data-expanded'),phase:x.querySelector('[data-transport]')?.getAttribute('data-transport'),rotor:x.querySelector('[data-spinning]')!==null}))}),{cause:err})})
      const blocked = await proof()
      const cue = blocked.events.findIndex(e => e.kind === 'cue')
      const firstPlay = blocked.events.findIndex(e => e.kind === 'play-call')
      assert.ok(cue >= 0 && cue < firstPlay)
      assert.equal(blocked.events[cue].phase, 'seated')
      assert.ok(blocked.events[cue].matrix && blocked.events[cue].matrix !== 'none' && blocked.events[cue].matrix !== 'matrix(1, 0, 0, 1, 0, 0)')
      assert.equal(blocked.preflights, 1)
      assert.equal(blocked.events.some(e => e.kind === 'playing'), false)
      assert.equal(blocked.paused, true)
      assert.equal(await page.locator('[data-cd-levels] meter').evaluateAll(nodes=>nodes.every(x=>(x as HTMLMeterElement).value===0)), true)
      const deckPlay = page.getByRole('button', { name: '播放唱片' })
      const deckPause = page.getByRole('button', { name: '暂停播放' })
      await deckPlay.click()
      await deckPause.waitFor().catch(async () => { throw new Error(JSON.stringify({ proof:await proof(), errors, requests, status:await page.locator('#status').innerText() })) })
      await page.waitForFunction(() => [...document.querySelectorAll('meter')].some(x=>x.value>0))
      const afterPlay = await proof()
      assert.ok(afterPlay.events.some(e => e.kind === 'playing' && e.cd))
      assert.equal(afterPlay.events.filter(e => e.kind === 'trusted-retry').at(-1)?.trusted, true)
      assert.equal(afterPlay.preflights, 1, 'trusted retry uses committed lease, without another preflight')
      assert.ok(afterPlay.source.includes(endpoint + '/clip-fixture/audio'))
      assert.ok(fixture.opened.length > 0, 'native audio accepted media bytes from real HTTP ranges')

      await deckPause.click()
      await deckPlay.waitFor()
      const stopped = await proof()
      assert.equal(stopped.paused, true)
      assert.equal(await page.locator('[data-cd-levels] meter').evaluateAll(nodes=>nodes.every(x=>(x as HTMLMeterElement).value===0)), true)
      await deckPlay.click()
      await deckPause.waitFor().catch(async () => { throw new Error(JSON.stringify({ proof:await proof(), errors, requests, status:await page.locator('#status').innerText() })) })
      const latest = await proof()
      assert.ok(latest.events.filter(e=>e.kind==='play-call').at(-1)!.time! >= stopped.time - .05)

      await page.locator('#navigate').click()
      assert.equal(await page.locator('#route').innerText(), 'other')
      await open.click()
      assert.equal((await proof()).paused, false)
      await open.click()
      await page.locator('#replace').click()
      await open.click()
      await page.waitForFunction(() => [...document.querySelectorAll('meter')].some(x=>x.value>0)
        && (window as unknown as {fixtureProof:{events:{kind:string}[]}}).fixtureProof.events.filter(e=>e.kind==='cue').length===2).catch(async () => { throw new Error(JSON.stringify({ proof: await proof(), errors, requests, status: await page.locator('#status').innerText(), tray: await page.locator('[data-cd-deck]').evaluate(x=>({expanded:x.getAttribute('data-expanded'), transport:x.querySelector('[data-transport]')?.getAttribute('data-transport'), playing:x.querySelector('[data-spinning]') !== null, readout:x.querySelector('[data-cd-readout]')?.textContent})) })) })
      await page.locator('#stale').click()
      assert.equal((await proof()).events.at(-1)?.accepted, false)
      await page.locator('#takeover').click()
      await page.waitForFunction(() => {
        const f=(window as unknown as {fixtureProof:{source:string;paused:boolean;events:{kind:string;cd?:boolean}[]}}).fixtureProof
        return f.source.endsWith('/fixture-ordinary.wav') && !f.paused && f.events.some(e=>e.kind==='playing'&&e.cd===false)
      })
      assert.equal(await page.locator('[data-cd-levels] meter').evaluateAll(nodes=>nodes.every(x=>(x as HTMLMeterElement).value===0)), true)
      await page.locator('#replace').click()
      await open.click()
      await deckPause.waitFor().catch(async () => { throw new Error(JSON.stringify({ proof:await proof(), errors, requests, status:await page.locator('#status').innerText() })) })
      await page.locator('#identity').click()
      await page.locator('[data-transport="empty"]').waitFor({state:'attached'})
      assert.equal(await page.locator('[data-cd-deck]').getAttribute('data-compact'),'empty')
      assert.equal((await proof()).paused, true)
      assert.equal((await proof()).sourceAssigned, false, 'identity reset removes assigned source')
      assert.equal(await page.locator('[data-cd-levels] meter').evaluateAll(nodes=>nodes.every(x=>(x as HTMLMeterElement).value===0)), true)
      assert.equal(errors.length, 0, errors.join('\n'))
      assert.ok(requests.every(url=>new URL(url).origin===new URL(address).origin))
      await context.close()
    } finally { await browser.close() }
  })
}