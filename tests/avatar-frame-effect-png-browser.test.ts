import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const url = 'https://png-test-123.cos.ap-guangzhou.myqcloud.com/avatar-frame-effect-png/2026-12/12345678-1234-1234-1234-123456789abc.png'
const overlay = { id: 'wide', assetUrl: url, sourceWidth: 1024, sourceHeight: 512, offsetX: -20, offsetY: -20, scale: 1, angle: 0, opacity: 1, enabled: true, layer: 'FRONT' }
const legacy = { enabled: true, effects: [{ type: 'COIN_RISE', count: 1 }] }
const face = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="30"/></svg>'

const program = [
  "import {createRoot} from 'react-dom/client'",
  "import {useState} from 'react'",
  "import {AvatarFramePreview} from './components/avatar/AvatarFramePreview'",
  "import {FrameEffectPngEditor} from './app/admin/avatar-frames/FrameEffectPngEditor'",
  "const effect = " + JSON.stringify(overlay),
  "const legacy = " + JSON.stringify(legacy),
  "const base = { frameScale: 1, avatarOffsetX: 0, avatarOffsetY: 0, avatarScale: 1 }",
  "function Case() { const [layers,setLayers] = useState([effect]); return <main style={{padding:16,maxWidth:320}}><div style={{padding:36}}><AvatarFramePreview frameImageUrl='/face.svg' frameName='Big' avatarUrl='/face.svg' placement={{...base,effects:{...legacy,pngOverlays:layers}}} size={120} effectsMode='full'/><AvatarFramePreview frameImageUrl='/face.svg' frameName='Small' avatarUrl='/face.svg' placement={{...base,effects:{...legacy,pngOverlays:layers}}} size={48} effectsMode='full'/><AvatarFramePreview frameImageUrl='/face.svg' frameName='Legacy' avatarUrl='/face.svg' placement={{...base,effects:legacy}} size={48} effectsMode='full'/><button id='nearby' onClick={e=>e.currentTarget.dataset.clicked='yes'}>click</button></div><FrameEffectPngEditor layers={layers} uploadEnabled={true} onChange={setLayers} /></main> }",
  "createRoot(document.getElementById('root')).render(<Case/>)",
].join('\n')

test('real editor and wear renderer agree across sizes without resizing avatar or blocking clicks', {
  skip: process.env.AVATAR_FRAME_EFFECT_PNG_BROWSER_QA !== '1', timeout: 120_000,
}, async () => {
  const [code, css, png] = await Promise.all([buildFixtureBundle(program), productionCss(),
    sharp({ create: { width: 1024, height: 512, channels: 4, background: { r: 210, g: 40, b: 60, alpha: .6 } } }).png().toBuffer()])
  const browser = await chromium.launch()
  try {
    for (const width of [320, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      try {
        await serveShell(context, css + '\n' + code.css)
        await context.route('**/face.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: face }))
        await context.route(url, route => route.fulfill({ contentType: 'image/png', body: png }))
        await context.route('**/api/admin/avatar-frames/effect-png', async route => {
          assert.equal(route.request().method(), 'POST')
          assert.equal(route.request().headers()['content-type'], 'image/png')
          assert.deepEqual(route.request().postDataBuffer(), png)
          await route.fulfill({ status: 201, json: { imageUrl: url, uploadReceipt: 'synthetic-qA', width: 1024, height: 512 } })
        })
        const page = await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({ content: code.js })
        const art = page.locator('[data-avatar-frame-png-overlay="wide"]')
        await art.first().waitFor()
        assert.equal(await art.count(), 2)
        const geometry = () => art.evaluateAll(elements => elements.map(element => {
          const layer = element.getBoundingClientRect(), frame = element.parentElement!.getBoundingClientRect()
          return { ratio: layer.width / layer.height, x: (layer.left + layer.width / 2 - frame.left) / frame.width,
            y: (layer.top + layer.height / 2 - frame.top) / frame.height, frame: frame.width, extendsLeft: layer.left < frame.left }
        }))
        const first = await geometry()
        assert.ok(first.every(({ ratio, x, y, extendsLeft }) => Math.abs(ratio - 2) < .01 && Math.abs(x - .3) < .01 && Math.abs(y - .3) < .01 && extendsLeft))
        assert.ok(first[0].frame > first[1].frame)
        const legacyParticle = page.locator('[data-avatar-frame-preview="Legacy"] .avatar-effect-coin-rise')
        await legacyParticle.waitFor()
        assert.equal(await legacyParticle.count(), 1)
        const drag = page.getByRole('button', { name: '拖动特效位置' })
        const target = await drag.boundingBox()
        assert.ok(target)
        await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
        await page.mouse.down()
        await page.mouse.move(target.x + target.width / 2 + 14, target.y + target.height / 2 + 14)
        await page.mouse.up()
        assert.ok((await geometry()).every(({ x, y, frame }, i) => Math.abs(x - .4) < .01 && Math.abs(y - .4) < .01 &&
          frame === first[i].frame))
        await page.getByLabel('动画', { exact: true }).selectOption('BREATHING_GLOW')
        await page.waitForFunction(() => document.querySelector('[data-avatar-frame-png-overlay="wide"] img')?.getAnimations().length === 1)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.waitForFunction(() => document.querySelector('[data-avatar-frame-png-overlay="wide"] img')?.getAnimations().length === 0)
        const response = page.waitForResponse('**/api/admin/avatar-frames/effect-png', { timeout: 8000 })
        await page.getByLabel('添加特效 PNG').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: png })
        assert.equal((await response).status(), 201)
        const newLayer = page.getByLabel('编辑图层').locator('option').filter({ hasText: '图层 2' })
        await newLayer.waitFor({ state: 'attached', timeout: 8000 }).catch(async cause => {
          throw new Error('second layer missing: ' + await page.getByRole('status').allTextContents(), { cause })
        })
        await page.locator('#nearby').click()
        assert.equal(await page.locator('#nearby').getAttribute('data-clicked'), 'yes')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      } finally { await context.close() }
    }
  } finally { await browser.close() }
})

const particleUrl = 'https://png-test-123.cos.ap-guangzhou.myqcloud.com/avatar-frame-particles/2026-12/12345678-1234-1234-1234-123456789abc.png'
const originalProgram = [
  "import {createRoot} from 'react-dom/client'",
  "import {useState} from 'react'",
  "import {FrameEffectsEditor} from './app/admin/avatar-frames/FrameEffectsEditor'",
  "import {normalizeAvatarFrameEffects} from './lib/avatar-frame-effects'",
  "const base = { frameScale: 1, avatarOffsetX: 0, avatarOffsetY: 0, avatarScale: 1, imageUrl:'/face.svg', name:'Fixture' }",
  "function Case() { const [config,setConfig] = useState(normalizeAvatarFrameEffects({enabled:true,effects:[{ type:'COIN_RISE',count:2,speed:2,offsetX:13,offsetY:-5 }]})); return <main style={{padding:8}}><FrameEffectsEditor frames={[]} form={{...base,effects:config}} avatarUrl='/face.svg' onChange={setConfig} pngOverlayUploads={true}/><pre id='config' style={{display:'none'}}>{JSON.stringify(config)}</pre></main> }",
  "createRoot(document.getElementById('root')).render(<Case/>)",
].join('\n')

test('original editor uploads a non-square particle at phone widths and replaces only its asset', {
  skip: process.env.AVATAR_FRAME_EFFECT_PNG_BROWSER_QA !== '1', timeout: 120_000,
}, async () => {
  const [code,css,png] = await Promise.all([buildFixtureBundle(originalProgram),productionCss(),
    sharp({create:{width:665,height:806,channels:4,background:{r:210,g:40,b:60,alpha:.6}}}).png().toBuffer()])
  const browser=await chromium.launch()
  try {
    for(const width of [320,390]) {
      const context=await browser.newContext({viewport:{width,height:800}})
      try {
        await serveShell(context,css+'\n'+code.css)
        await context.route('**/face.svg',route=>route.fulfill({contentType:'image/svg+xml',body:face}))
        await context.route(particleUrl,route=>route.fulfill({contentType:'image/png',body:png}))
        let uploads=0
        await context.route('**/api/admin/avatar-frames/upload', async route=>{
          uploads++; assert.equal(route.request().method(),'POST')
          const multipart=route.request().postDataBuffer()!
          assert.ok(multipart.includes(png)); assert.ok(multipart.includes(Buffer.from('particle')))
          await route.fulfill({status:200,json:{imageUrl:particleUrl,width:665,height:806}})
        })
        const page=await context.newPage();await page.goto('http://post-qa.test/');await page.addScriptTag({content:code.js})
        const input=page.getByLabel(/自定义透明 PNG/);await input.waitFor()
        assert.equal(await page.getByLabel('添加特效 PNG').count(),0)
        const readConfig=async()=>JSON.parse(await page.locator('#config').textContent()||'{}')
        const old=await readConfig();const response=page.waitForResponse('**/api/admin/avatar-frames/upload')
        await input.setInputFiles({name:'tall.png',mimeType:'image/png',buffer:png});assert.equal((await response).status(),200)
        const art=page.locator('.avatar-effect-coin-rise img:visible').first();await art.waitFor()
        await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLImageElement>('.avatar-effect-coin-rise img')).some(i=>i.naturalWidth===665&&i.naturalHeight===806))
        assert.equal(await art.evaluate(i=>getComputedStyle(i).objectFit),'contain')
        assert.deepEqual((await readConfig()).effects,[{...old.effects[0],assetUrl:particleUrl}])
        assert.equal((await readConfig()).pngOverlays?.length||0,0);assert.equal(uploads,1)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
        await page.getByRole('button',{name:'恢复内置素材'}).click()
        assert.deepEqual((await readConfig()).effects,[{...old.effects[0],assetUrl:null}])
      } finally {await context.close()}
    }
  } finally {await browser.close()}
})