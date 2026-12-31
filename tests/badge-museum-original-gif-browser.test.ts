import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { BadgeExhibitionHall } from './components/BadgeExhibitionHall'
  import { BadgeMuseumPreview } from './components/BadgeMuseumPreview'
  const rows = Array.from({length: 12}, (_, index) => ({ id: 'asset-' + index, name: 'Museum ' + index, sortOrder: index,
    status: index === 2 ? 'HIDDEN' : 'OBTAINED', isGrayed: index === 3, isEnabled: true, isWearable: true, isEquipped: false,
    visibility: 'PUBLIC', imageUrl: '/asset-poster.png', hasMotion: index > 0, effectType: 'NONE', rarity: 'COMMON' }))
  const root = createRoot(document.getElementById('root'))
  root.render(<><button onClick={() => root.render(<BadgeMuseumPreview adminMotion motionBadgeId="hidden-admin-fixture" name="Admin preview" imageUrl="/asset-poster.png" />)}>Admin preview test</button>
    <BadgeExhibitionHall gallery={{ isAuthenticated: false, items: rows,
    series: [], collectibleTotal: rows.length, collectibleObtainedCount: 0, completionPercentage: 0 }} /></>)
`

test('gallery issues zero GIF requests; one visible detail requests one motion image and never upgrades static or grayed cards', {
  skip: process.env.BADGE_MUSEUM_ORIGINAL_GIF_QA !== '1', timeout: 120_000,
}, async () => {
  const hall = resolve('components/BadgeExhibitionHall.tsx')
  const source = (await readFile(hall, 'utf8')).replace("import './badgeMuseumHall.css'", '')
  const [bundle, css, hallCss, poster, posterHd, gif] = await Promise.all([
    buildFixtureBundle(entry, new Map([[hall, source]])), productionCss(), readFile('components/badgeMuseumHall.css', 'utf8'),
    sharp({ create: { width: 192, height: 144, channels: 4, background: '#22dd22' } }).png().toBuffer(),
    sharp({ create: { width: 768, height: 576, channels: 4, background: '#22dd22' } }).webp({lossless:true}).toBuffer(),
    sharp(Buffer.concat([Buffer.alloc(768*576*4,Buffer.from([255,0,0,255])),Buffer.alloc(768*576*4,Buffer.from([0,255,0,255]))]), { raw: { width: 768, height: 1152, channels: 4, pageHeight: 576 } })
      .gif({ delay: [300, 300], loop: 0, dither: 0, keepDuplicateFrames: true }).toBuffer(),
  ])
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 800 }, reducedMotion: 'no-preference' })
    await serveShell(context, css + '\n' + bundle.css + '\n' + hallCss)
    const grants: string[] = [], images: string[] = [], posters: string[] = []
    let adminGrants = 0
    let deny = false
    const canonical: string[] = []
    const detailPosters: string[] = []
    await context.route('**/api/admin/badges/hidden-admin-fixture/motion', route => {
      adminGrants++
      return route.fulfill({ json: { url: 'https://motion-qa.test/hidden-admin-fixture.gif' } })
    })
    await context.route('**/asset-poster.png', route => {
      posters.push(route.request().url())
      return route.fulfill({ body: poster, contentType: 'image/png' })
    })
    await context.route('**/api/badges/*/motion', route => {
      const id = new URL(route.request().url()).pathname.split('/')[3]
      grants.push(id)
      if (deny && id === 'asset-1') return route.fulfill({ status:404,body:'' })
      return route.fulfill({ json: { url: 'https://motion-qa.test/' + id + '.gif', displayBytes:gif.length, detailPosterUrl:'https://motion-qa.test/'+id+'.webp' } })
    })
    await context.route(/^https:\/\/motion-qa\.test\/[^/]+\.webp$/, async route => {
      detailPosters.push(new URL(route.request().url()).pathname)
      if (route.request().url().includes('asset-5')) await new Promise(resolve=>setTimeout(resolve,250))
      return route.fulfill({ body:posterHd,contentType:'image/webp',headers:{'access-control-allow-origin':'*'} })
    })
    await context.route(/^https:\/\/motion-qa\.test\/[^/]+\.gif$/, async route => {
      const pathname=new URL(route.request().url()).pathname
      canonical.push(pathname)
      await new Promise(resolve=>setTimeout(resolve,1400))
      if (pathname==='/asset-4.gif') return route.abort('failed') // simulate blocked CORS fetch without relying on route.fulfill CORS emulation
      return route.fulfill({body:gif,contentType:'image/gif',headers:{'access-control-allow-origin':'*'}})
    })
    await context.route(/^https:\/\/motion-qa\.test\/[^/]+\.gif\?playback=/, route => {
      images.push(new URL(route.request().url()).pathname)
      return route.fulfill({ body: gif, contentType: 'image/gif' })
    })
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    const cards = page.locator('.badge-museum-item')
    await cards.last().waitFor()
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>('.badge-museum-item img'))
      .some(img => img.complete && img.naturalWidth > 0))
    assert.ok(posters.length > 0)
    assert.deepEqual(grants, [])
    assert.deepEqual(images, [])
    await cards.filter({ hasText: 'Museum 0' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.equal(await dialog.locator('[data-badge-museum-motion]').count(), 0)
    await dialog.getByRole('button', { name: /关闭/ }).click()
    await cards.filter({ hasText: 'Museum 3' }).click()
    await dialog.waitFor()
    assert.equal(await dialog.locator('[data-badge-museum-motion]').count(), 0)
    await dialog.getByRole('button', { name: /关闭/ }).click()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await cards.getByText('Museum 1', { exact: true }).click()
    await dialog.waitFor()
    // Reduced motion may show the authorized HD last frame, never GIF bytes.
    await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLImageElement>('[role=dialog] img')).some(img=>!img.hidden&&img.naturalWidth===768))
    assert.deepEqual(grants, ['asset-1'])
    assert.deepEqual(canonical, [])
    assert.deepEqual(images, [])
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLImageElement>('[role=dialog] img')).some(img=>!img.hidden&&img.naturalWidth===768))
    assert.equal(await dialog.locator('[data-badge-museum-motion-foil]').count(),0)
    const motion = dialog.locator('[data-badge-museum-motion]')
    await motion.waitFor()
    assert.equal(await motion.count(), 1)
    const foil = dialog.locator('[data-badge-museum-motion-foil]')
    await foil.waitFor()
    assert.equal(await foil.getAttribute('src'), await motion.getAttribute('src'), 'foil uses the same animated image, not its still poster')
    assert.equal(await foil.getAttribute('aria-hidden'), 'true')
    assert.notEqual(await foil.evaluate(el => getComputedStyle(el).maskImage), 'none')
    const card = dialog.getByRole('group', { name: /浮雕收藏卡/ })
    await card.press('ArrowRight')
    await card.press('ArrowRight')
    await page.waitForFunction(() => {
      const shine = document.querySelector('[data-badge-museum-motion-foil]')
      return shine && Number(getComputedStyle(shine).opacity) > 0.22
    })
    // Check real rendered pixels while the foil overlay is still present.
    const box = await motion.boundingBox()
    assert.ok(box)
    const clip = { x: Math.round(box.x + box.width / 2) - 2, y: Math.round(box.y + box.height / 2) - 2, width: 4, height: 4 }
    const seen = new Set<string>()
    for (let attempt = 0; attempt < 20 && seen.size < 2; attempt++) {
      const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer()
      let red = 0, green = 0
      for (let i = 0; i < pixels.length; i += 3) { red += pixels[i]; green += pixels[i + 1] }
      if (red > green + 300) seen.add('red')
      if (green > red + 300) seen.add('green')
      if (seen.size < 2) await page.waitForTimeout(45)
    }
    assert.deepEqual([...seen].sort(), ['green', 'red'])
    assert.deepEqual(grants, ['asset-1','asset-1'])
    assert.deepEqual(canonical, ['/asset-1.gif'])
    assert.deepEqual(images, [])
    const firstPlaybackUrl = await motion.getAttribute('src')
    assert.ok(firstPlaybackUrl?.startsWith('blob:'))
    await dialog.getByRole('button', { name: /关闭/ }).click()
    assert.equal(await page.locator('[data-badge-museum-motion]').count(), 0)
    await cards.getByText('Museum 1', { exact: true }).click()
    await motion.waitFor()
    await foil.waitFor()
    assert.notEqual(await motion.getAttribute('src'), firstPlaybackUrl)
    assert.equal(await foil.getAttribute('src'), await motion.getAttribute('src'))
    assert.deepEqual(grants, ['asset-1', 'asset-1','asset-1'])
    assert.deepEqual(canonical, ['/asset-1.gif'])
    assert.deepEqual(images, [])
    assert.equal(await page.evaluate(async url=>{try{await fetch(url!);return false}catch{return true}},firstPlaybackUrl),true,'closed playback URL revoked')
    await dialog.getByRole('button', { name: /关闭/ }).click()
    deny=true
    await cards.getByText('Museum 1',{exact:true}).click()
    await dialog.waitFor()
    await page.waitForFunction(()=>document.querySelector('[role=dialog] img[data-small-still]')!==null)
    assert.equal(await dialog.locator('[data-badge-museum-motion]').count(),0)
    assert.deepEqual(canonical,['/asset-1.gif'])
    await dialog.getByRole('button',{name:/关闭/}).click()
    await cards.getByText('Museum 4',{exact:true}).click()
    await foil.waitFor()
    assert.ok((await motion.getAttribute('src'))?.includes('?playback='),'CORS fallback uses native GIF')
    assert.deepEqual(canonical,['/asset-1.gif','/asset-4.gif'])
    assert.deepEqual(images,['/asset-4.gif'])
    await dialog.getByRole('button',{name:/关闭/}).click()
    await cards.getByText('Museum 5',{exact:true}).click()
    await dialog.waitFor()
    const small = dialog.locator('img[data-small-still]').first()
    await small.waitFor()
    assert.equal(await small.evaluate(el=>getComputedStyle(el).objectFit),'scale-down')
    await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLImageElement>('[role=dialog] img')).some(img=>!img.hidden&&img.naturalWidth===768&&img.naturalHeight===576))
    assert.equal(await dialog.locator('[data-badge-museum-motion-foil]').count(),0,'HD still arrived before slow GIF on first open')
    await foil.waitFor()
    assert.ok((await motion.getAttribute('src'))?.startsWith('blob:'))
    await dialog.getByRole('button',{name:/关闭/}).click()
    await page.getByRole('button', { name: 'Admin preview test' }).click()
    const adminMotion = page.locator('[data-badge-museum-motion]')
    const adminFoil = page.locator('[data-badge-museum-motion-foil]')
    await adminFoil.waitFor()
    assert.equal(await adminMotion.getAttribute('src'), await adminFoil.getAttribute('src'))
    assert.equal(adminGrants, 1)
    assert.deepEqual(grants, ['asset-1','asset-1','asset-1','asset-1','asset-4','asset-5'])
  } finally {
    await browser.close()
  }
})

// The original anonymous fixture never exercises the detail-response replacement.
test('authenticated museum refresh retains the verified motion hint and removes it after revocation', {
  skip: process.env.BADGE_MUSEUM_ORIGINAL_GIF_QA !== '1', timeout: 120_000,
}, async () => {
  const hall=resolve('components/BadgeExhibitionHall.tsx')
  const source=(await readFile(hall,'utf8')).replace("import './badgeMuseumHall.css'",'')
  const [bundle,css,hallCss,poster,gif]=await Promise.all([
    buildFixtureBundle(entry.replace('isAuthenticated: false','isAuthenticated: true'),new Map([[hall,source]])),
    productionCss(),readFile('components/badgeMuseumHall.css','utf8'),
    sharp({create:{width:192,height:144,channels:4,background:'#22dd22'}}).png().toBuffer(),
    sharp(Buffer.concat([Buffer.alloc(192*144*4,Buffer.from([255,0,0,255])),Buffer.alloc(192*144*4,Buffer.from([0,255,0,255]))]),{raw:{width:192,height:288,channels:4,pageHeight:144}}).gif({delay:[300,300],loop:0,dither:0,keepDuplicateFrames:true}).toBuffer(),
  ])
  const browser=await chromium.launch()
  try {
    const context=await browser.newContext({viewport:{width:390,height:800},reducedMotion:'no-preference'})
    await serveShell(context,css+'\n'+bundle.css+'\n'+hallCss)
    let revoked=false,refreshes=0,grants=0
    await context.route('**/asset-poster.png',route=>route.fulfill({body:poster,contentType:'image/png'}))
    await context.route('**/api/users/me/badges/asset-1',route=>{refreshes++;return route.fulfill({json:{badge:{id:'asset-1',name:'Museum 1',description:'Fresh server detail '+refreshes,sortOrder:1,status:'OBTAINED',isEnabled:true,isWearable:true,isEquipped:false,visibility:'PUBLIC',imageUrl:'/asset-poster.png',...(revoked?{}:{hasMotion:true}),effectType:'NONE',rarity:'COMMON'}}})})
    await context.route('**/api/users/me/badge-tasks/**',route=>route.fulfill({status:404,body:''}))
    await context.route('**/api/badges/asset-1/motion',route=>{grants++;return route.fulfill({json:{url:'https://motion-qa.test/authenticated.gif',displayBytes:gif.length}})})
    await context.route('https://motion-qa.test/authenticated.gif',async route=>{await new Promise(resolve=>setTimeout(resolve,500));return route.fulfill({body:gif,contentType:'image/gif',headers:{'access-control-allow-origin':'*'}})})
    const page=await context.newPage();await page.goto('http://post-qa.test/');await page.addScriptTag({content:bundle.js})
    await page.locator('.badge-museum-item').getByText('Museum 1',{exact:true}).click()
    const dialog=page.getByRole('dialog'), motion=dialog.locator('img[data-badge-museum-motion][aria-hidden="false"]')
    await dialog.getByText('Fresh server detail 1',{exact:true}).waitFor()
    await motion.waitFor()
    const first=await motion.getAttribute('src');assert.ok(first?.startsWith('blob:'));assert.equal(grants,1)
    await page.evaluate(()=>window.dispatchEvent(new Event('eason-badge-progress-updated')))
    await dialog.getByText('Fresh server detail 2',{exact:true}).waitFor()
    assert.equal(await motion.getAttribute('src'),first,'ordinary refresh does not restart the active GIF')
    revoked=true;await page.evaluate(()=>window.dispatchEvent(new Event('eason-badge-progress-updated')))
    await dialog.getByText('Fresh server detail 3',{exact:true}).waitFor()
    await motion.waitFor({state:'detached'})
    assert.equal(await page.evaluate(async url=>{try{await fetch(url!);return false}catch{return true}},first),true,'revoked playback URL released')
  } finally { await browser.close() }
})
