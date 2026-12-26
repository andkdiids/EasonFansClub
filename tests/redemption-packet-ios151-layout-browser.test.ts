import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import postcss from 'postcss'
import { webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

// Safari 15.1 cannot parse svh or overflow:clip. In a custom property the
// unknown dimension is retained as tokens and only fails when substituted.
function withoutModernViewport(css: string) {
  const sheet = postcss.parse(css)
  sheet.walkAtRules('supports', rule => {
    if (/\b\d+svh\b/.test(rule.params)) rule.remove()
  })
  sheet.walkDecls(decl => {
    if (/\d+svh\b/.test(decl.value)) {
      if (decl.prop.startsWith('--')) decl.value=decl.value.replace(/(\d+)svh\b/g,'$1unsupportedvh')
      else decl.remove()
    } else if (decl.prop === 'overflow' && decl.value === 'clip') decl.remove()
  })
  return sheet.toString()
}


test('packet CSS keeps supported fallback dimensions outside the svh feature query', async () => {
  const css=await readFile('app/material-redemptions/redeem/packet/packet.module.css','utf8')
  const legacy=postcss.parse(withoutModernViewport(css))
  const values=new Map<string,string>()
  legacy.walkRules(rule=>{
    if (['.screen','.stage','.envelope'].includes(rule.selector))
      rule.walkDecls(decl=>{values.set(rule.selector+':'+decl.prop,decl.value)})
  })
  assert.equal(values.get('.screen:min-height'),'100vh')
  assert.equal(values.get('.screen:overflow'),'hidden')
  assert.equal(values.get('.stage:--card-length'),'clamp(234px, 51vh, 408px)')
  assert.equal(values.get('.stage:--pocket-mouth'),'clamp(40px, 7vh, 58px)')
  assert.equal(values.get('.stage:--packet-length'),'clamp(352px, 62vh, 520px)')
  assert.equal(values.get('.envelope:--hinge'),'clamp(72px, 12vh, 96px)')
})
test('packet envelope and history retain geometry without small viewport units', {
  skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90000,
}, async () => {
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerId="synthetic-viewer" />)
  `)
  const globals=await productionCss()
  const browser=await webkit.launch()
  try {
    for (const legacy of [true,false]) for (const viewport of [{width:320,height:568},{width:390,height:844}]) {
      const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,reducedMotion:'reduce'})
      try {
        await serveShell(context,globals+(legacy?withoutModernViewport(bundle.css):bundle.css))
        await context.route('**/api/redemption-codes/packets*',route=>{
          assert.equal(route.request().method(),'GET','history must not send a claim')
          return route.fulfill({json:{records:[]}})
        })
        const page=await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({content:'window.__name = fn => fn'})
        await page.addScriptTag({content:bundle.js})
        await page.getByRole('button',{name:'开',exact:true}).waitFor()
        const geometry=await page.evaluate(()=>{
          const screen=document.querySelector('main')!
          const envelope=document.querySelector('.envelope')!
          const flap=document.querySelector('.flap')!
          return {screen:screen.getBoundingClientRect().height,envelope:envelope.getBoundingClientRect().height,flap:flap.getBoundingClientRect().height,top:envelope.getBoundingClientRect().top,scrollWidth:document.documentElement.scrollWidth,width:innerWidth}
        })
        assert.ok(geometry.screen>=viewport.height-1,JSON.stringify({legacy,viewport,geometry}))
        assert.ok(geometry.envelope>=352,JSON.stringify({legacy,viewport,geometry}))
        assert.ok(geometry.flap>=72,JSON.stringify({legacy,viewport,geometry}))
        assert.ok(geometry.top>=0,JSON.stringify({legacy,viewport,geometry}))
        assert.ok(geometry.scrollWidth<=geometry.width,JSON.stringify({legacy,viewport,geometry}))
        await page.getByRole('button',{name:'领取记录',exact:true}).click()
        await page.getByRole('heading',{name:'领取记录'}).waitFor()
        const card=await page.locator('.withdrawnCard').boundingBox()
        assert.ok(card&&card.height>=234&&card.width>0,JSON.stringify({legacy,viewport,card}))
        await page.getByRole('button',{name:'返回红包'}).click()
        await page.getByRole('button',{name:'开',exact:true}).waitFor()
        console.info('PACKET_VIEWPORT_GEOMETRY',JSON.stringify({legacy,viewport,geometry,cardHeight:card?.height}))
      } finally {await context.close()}
    }
  } finally {await browser.close()}
})
