import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const localRequire=createRequire(import.meta.url)
const output=process.env.ANGEL_GIFT_CD_DECK_OUTPUT

test('floating CD deck exposes physical states without audio or draw side effects', {
  skip: process.env.ANGEL_GIFT_CD_DECK_BROWSER !== '1',
  timeout: 90000,
}, async () => {
  const esbuild=createRequire(localRequire.resolve('tsx/package.json'))('esbuild') as { build(input:Record<string, unknown>): Promise<{outputFiles:{path:string;text:string}[]}> }
  const entry=`
    import { useRef, useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import AngelGiftCdDeck, { useCdDeckTray } from './components/AngelGiftCdDeck'
    import { useAngelGiftCdDrag } from './components/useAngelGiftCdDrag'
    function Fixture() {
      const [expanded, setExpanded]=useState(false)
      const transport=useCdDeckTray(true,false)
      const [clicks, setClicks]=useState(0)
      const [play, setPlay]=useState(null)
      const [requests, setRequests]=useState([])
      const [supported, setSupported]=useState(false)
      const target=useRef(null)
      const serial=transport.tray?.serial
      const gesture=useAngelGiftCdDrag({target,onArm:()=>setExpanded(true),onDrop:(disc,point)=>transport.load(disc,point)})
      return <>
        <button id="source" onPointerDown={event=>gesture.begin(event,'fixture-disc')} onClickCapture={gesture.preventDragClick} onClick={()=>setClicks(clicks+1)}>Disc</button>
        <output id="clicks">{clicks}</output>
        <output id="cues">{JSON.stringify(requests)}</output>
        <button id="allow" onClick={()=>setSupported(true)}>Enable test-only playback</button>
        <button id="load-and-replace" onClick={()=>{transport.load("superseded");setTimeout(()=>transport.load("retained"),80)}}>Replace pending</button>
        <button id="replace" onClick={()=>transport.load('replacement-disc')}>Replace via keyboard</button>
        {gesture.drag && <div ref={gesture.ghost} id="ghost" style={{position:'fixed',left:0,top:0,pointerEvents:'none',zIndex:60}}>Disc moving</div>}
        <AngelGiftCdDeck expanded={expanded} onExpandedChange={setExpanded} dropTargetRef={target} dropState={gesture.drag ? gesture.drag.over ? 'over' : 'armed' : 'idle'}
          playback={supported && serial ? { serial, title: '測試曲目', autoplay: true, state: play?.serial === serial ? play.state : 'ready',
            levels: [0.14, 0.65, 0.9, 0.42, 0.21],
            requestPlay: value => {
              const rotor=document.querySelector('[data-cd-deck] [data-spinning]')
              const matrix=rotor && getComputedStyle(rotor).transform
              setRequests(previous=>[...previous,{ serial:value, phase:transport.tray?.phase, spinning:!!rotor, matrix }])
              setPlay({serial:value,state:'playing'})
            },
            requestPause: value=>setPlay({serial:value,state:'paused'})
          } : undefined}
          reduced={matchMedia('(prefers-reduced-motion: reduce)').matches}
          tray={transport.tray ? {serial:transport.tray.serial, title:transport.tray.disc, phase:transport.tray.phase, from:transport.tray.from,
            face:<svg viewBox="0 0 100 100" width="100%" height="100%" aria-label="fixture disc">
            <path fill="#926e52" fillRule="evenodd" d="M50 2a48 48 0 1 1 0 96 48 48 0 1 1 0-96Zm0 42a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z"/>
          </svg>} : undefined} onEject={transport.eject} />
      </>
    }
    createRoot(document.querySelector('main')).render(<Fixture />)
  `
  const assets=await esbuild.build({stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},outdir:'cd-deck-fixture',write:false,bundle:true,
    jsx:'automatic',platform:'browser',loader:{'.css':'local-css'},define:{'process.env.NODE_ENV':'"production"'}})
  const origin='https://cd-deck-fixture.invalid'
  const browser=await chromium.launch({channel:process.env.ANGEL_GIFT_CHROMIUM_CHANNEL})
  if(output) await mkdir(output,{recursive:true})
  try{
    for(const [width,height] of [[1280,800],[390,844],[320,568],[740,390]]){
      const context=await browser.newContext({viewport:{width,height},hasTouch:width===390,reducedMotion:width===390?'reduce':'no-preference'})
      const requests:string[]=[]
      const errors:string[]=[]
      await context.route('**/*',route=>{
        const req=route.request()
        requests.push(req.url())
        const file=assets.outputFiles.find(entry=>req.url().endsWith(entry.path.split(/[\\/]/).at(-1)!))
        if(file) return route.fulfill({body:file.text,contentType:file.path.endsWith('.css')?'text/css':'application/javascript'})
        if(req.url()!==origin+'/') return route.fulfill({status:404})
        const css=assets.outputFiles.find(entry=>entry.path.endsWith('.css'))!.path.split(/[\\/]/).at(-1)
        const js=assets.outputFiles.find(entry=>entry.path.endsWith('.js'))!.path.split(/[\\/]/).at(-1)
        return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/'+css+'"><style>:root{--mobile-bottom-nav-total:62px;font-family:system-ui;background:#231927;color:white}main{min-height:140vh}.mock-dock,.mock-top{position:fixed;height:44px;width:44px;right:12px;bottom:24px}.mock-dock{right:76px}@media(max-width:767px){.mock-dock{right:0;bottom:134px}.mock-top{bottom:78px}}</style><button class="mock-dock">好友</button><button class="mock-top">↑</button><main></main><script src="/'+js+'" defer></script>'})
      })
      const page=await context.newPage()
      page.on('pageerror',error=>errors.push(error.message))
      await page.goto(origin)
      const deck=page.locator('[data-cd-deck]')
      const target=deck.locator('[data-cd-drop-target]')
      const assertOptics = async () => {
        const [opening, well, spindle, disc, meter] = await Promise.all([
          target.boundingBox(), ...['[data-cd-well]','[data-cd-spindle]','[data-tray-disc] svg','[data-cd-levels]']
            .map(selector => target.locator(selector).boundingBox()),
        ])
        assert.ok(opening && well && spindle && disc && meter, 'all optical parts visible')
        const axisX = well.x + well.width / 2
        const axisY = well.y + well.height / 2
        const offset = (opening.x + opening.width / 2 - axisX) / opening.width
        assert.ok(offset >= .06 && offset <= .10, 'the optical assembly has a modest measured left bias')
        assert.ok(meter.width >= 46 && meter.height >= 57, 'right-side meter has generous display area')
        for (const part of [spindle, disc]) {
          assert.ok(Math.abs(part.x + part.width / 2 - axisX) <= 1 &&
            Math.abs(part.y + part.height / 2 - axisY) <= 1,
            'disc, optical opening and spindle must share the optical axis: ' + JSON.stringify({width,height,part,opening,well,spindle,disc}))
        }
        assert.ok(meter.x - well.x - well.width > 4, 'right-side level meter cannot overlap the optical opening: '+JSON.stringify({width,height,opening,well,meter,gap:meter.x-well.x-well.width}))
      }
      const launch=deck.locator('button[aria-expanded]')
      await launch.waitFor()
      assert.equal(await target.isVisible(),false)
      const compact=(await launch.boundingBox())!, dock=(await page.locator('.mock-dock').boundingBox())!, top=(await page.locator('.mock-top').boundingBox())!
      assert.ok(compact.y+compact.height<=dock.y-2 && compact.y+compact.height<=top.y-2,'floating entrance must remain above both controls')
      await launch.click()
      await target.waitFor({state:'visible'})
      const b=(await target.boundingBox())!
      assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=width&&b.y+b.height<height)
      if(width<768) assert.ok(b.y+b.height<height-62,'tray stays above mobile navigation')
      const source=page.locator('#source')
      await source.click()
      assert.equal(await page.locator('#clicks').innerText(),'1','ordinary click remains distinct')
      assert.equal(await target.isVisible(),false,'outside click collapses the deck')
      await launch.click()
      const start=(await source.boundingBox())!
      const sx=start.x+start.width/2,sy=start.y+start.height/2
      const well=(await target.locator('[data-cd-well]').boundingBox())!
      const dx=well.x+well.width/2,dy=well.y+well.height/2
      await page.mouse.move(sx,sy)
      await page.mouse.down()
      await page.mouse.move(sx+12,sy+12)
      assert.equal(await target.getAttribute('data-drop-state'),'armed')
      await page.mouse.move(dx,dy,{steps:5})
      assert.equal(await target.getAttribute('data-drop-state'),'over')
      if(output && width===390) await page.screenshot({path:join(output,'cd-deck-phone-armed.png')})
      await page.keyboard.press('Escape')
      await page.mouse.up()
      assert.equal(await target.getAttribute('data-loaded'),null,'cancel does not load')
      assert.equal(await page.locator('#ghost').count(),0)
      await page.mouse.move(sx,sy)
      await page.mouse.down()
      await page.mouse.move(dx,dy,{steps:8})
      await page.mouse.up()
      assert.equal(await page.locator('#clicks').innerText(),'1','completed drop does not become a click')
      await target.and(page.locator('[data-transport="loading"]')).waitFor()
      await target.and(page.locator('[data-transport="seated"]')).waitFor()
      assert.equal(await target.getAttribute('data-loaded'),'true')
      await assertOptics()
      await launch.click()
      assert.equal(await target.isVisible(),false)
      assert.equal(await deck.getAttribute('data-compact'),'mini')
      assert.ok(await launch.locator('svg').evaluate(node=>{ const slot=node.parentElement!.parentElement!.getBoundingClientRect(), disc=node.getBoundingClientRect(); return Math.abs(slot.x+slot.width/2-disc.x-disc.width/2)<=1 && Math.abs(slot.y+slot.height/2-disc.y-disc.height/2)<=1 }), 'mini-player disc centers in own slot')
      await launch.click()
      assert.equal(await target.getAttribute('data-loaded'),'true','folding does not clear visual tray state')
      if(output && width===1280) await page.screenshot({path:join(output,'cd-deck-pc-loaded.png')})
      await deck.getByRole('button',{name:'退出唱片'}).click()
      await target.and(page.locator('[data-transport="ejecting"]')).waitFor()
      await page.locator('#replace').press('Enter')
      if (!(await target.isVisible())) await launch.click()
      await target.and(page.locator('[data-transport="seated"]')).waitFor()
      assert.equal(await deck.locator('[data-cd-readout]').innerText(),'试听尚未启用','preview has no playback or title without an adapter')
      assert.equal(await deck.getByRole('button',{name:'播放唱片'}).isDisabled(),true)
      assert.equal(await page.locator('#cues').innerText(),'[]')
      assert.equal(await target.locator('meter').evaluateAll(nodes=>nodes.every(node=>node instanceof HTMLMeterElement && node.value===0)),true)
      await deck.getByRole('button',{name:'退出唱片'}).click()
      await target.and(page.locator('[data-transport="empty"]')).waitFor()
      if(width===390) {
        const touch=await context.newCDPSession(page)
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:sx,y:sy}]})
        await target.locator('xpath=self::*[@data-drop-state="armed"]').waitFor()
        await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:dx,y:dy}]})
        assert.equal(await target.getAttribute('data-drop-state'),'over','touch hold activates the tray')
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        await target.and(page.locator('[data-transport="seated"]')).waitFor()
        assert.equal(await target.getAttribute('data-loaded'),'true')
        assert.equal(await page.locator('#clicks').innerText(),'1','touch release does not open the original disc')
        await deck.getByRole('button',{name:'退出唱片'}).click()
        await touch.detach()
      }
      await page.locator('#allow').click()
      await page.locator('#replace').press('Enter')
      await target.and(page.locator('[data-transport="loading"]')).waitFor({state:'attached'})
      await launch.click()
      await deck.getByRole('button',{name:'退出唱片'}).dispatchEvent('click')
      await target.and(page.locator('[data-transport="empty"]')).waitFor()
      assert.equal(await page.locator('#cues').innerText(),'[]','removing a loading disc must not request playback')
      await page.locator('#load-and-replace').click()
      await deck.getByRole('button',{name:'暂停唱片'}).waitFor({timeout:3000})
      await deck.getByRole('button',{name:'暂停唱片'}).click()
      assert.equal(await deck.getAttribute('data-compact'),'mini')
      assert.equal(await deck.getByRole('button',{name:'播放唱片',exact:true}).isVisible(),true)
      await deck.getByRole('button',{name:'播放唱片',exact:true}).click()
      assert.equal(await deck.getAttribute('data-compact'),'mini')
      await launch.click()
      await deck.getByRole('button',{name:'暂停播放'}).waitFor({timeout:3000})
      const cues=JSON.parse(await page.locator('#cues').innerText())
      assert.equal(cues.length,2,'one initial cue and one intentional mini-player resume; superseded disc may not request playback')
      assert.equal(cues[0].phase,'seated')
      assert.equal(cues[0].spinning,width!==390,'reduced motion waits for a paint without spinning')
      if(width!==390) assert.notEqual(cues[0].matrix,'matrix(1, 0, 0, 1, 0, 0)','spin really advanced before cue')
      assert.equal(await target.getByText('測試曲目').count(),0,'track text is not in the CD window')
      assert.match(await deck.locator('[data-cd-readout]').innerText(),/測試曲目/)
      assert.equal(await target.locator('meter').evaluateAll(nodes=>nodes.some(node=>node instanceof HTMLMeterElement && node.value>0)),true)
      await assertOptics()
      if(output && (width===1280||width===390)) await page.screenshot({path:join(output,'cd-deck-level-test-'+width+'.png')})
      await deck.getByRole('button',{name:'暂停播放'}).press('Enter')
      assert.equal(await target.locator('meter').evaluateAll(nodes=>nodes.every(node=>node instanceof HTMLMeterElement && node.value===0)),true)
      await assertOptics()
      await deck.getByRole('button',{name:'播放唱片'}).press('Enter')
      await deck.getByRole('button',{name:'暂停播放'}).waitFor()
      assert.equal(await page.locator('audio,video').count(),0)
      assert.ok(!requests.some(url=>/api\/|\/music|\.mp3/.test(url)))
      assert.deepEqual(errors,[])
      await context.close()
    }
  } finally {await browser.close()}
})
