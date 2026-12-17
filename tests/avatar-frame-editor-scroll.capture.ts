import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

async function run() {
  const bundle = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import {AvatarFrameManager} from './app/admin/avatar-frames/AvatarFrameManager'
    createRoot(document.querySelector('#root')).render(
     <AvatarFrameManager initialFrames={[{id:'frame',name:'Fixture',imageUrl:'/frame.svg',avatarScale:1,avatarOffsetX:0,avatarOffsetY:0,frameScale:1,status:'ACTIVE',sortOrder:0,defaultValidityType:'PERMANENT',source:'OFFICIAL',stats:{grantedUsers:0,equippedUsers:0,records:0}},{id:'creator-frame',name:'Creator fixture',imageUrl:'/frame.svg',avatarScale:1,avatarOffsetX:0,avatarOffsetY:0,frameScale:1,status:'ACTIVE',sortOrder:0,defaultValidityType:'PERMANENT',source:'CREATOR',creatorMarketStatus:'LISTED',stats:{grantedUsers:1,equippedUsers:1,records:1}}]} avatarUrl={null} avatarFallback="Fixture" />
    )
  `)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({viewport:{width:390,height:620}, isMobile:true, hasTouch:true})
    await serveShell(context, (await productionCss()) + bundle.css)
    await context.route('**/frame.svg', route => route.fulfill({contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="115" fill="none" stroke="cyan" /></svg>'}))
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:'window.__name = fn => fn;'})
    await page.addScriptTag({content:bundle.js})
    await page.locator('[data-admin-frame-card="frame"]').getByRole('button',{name:'编辑 / 定位'}).click()
    const dialog=page.getByRole('dialog',{name:'头像框配置'})
    const scroll=page.locator('[data-avatar-frame-editor-scroll]')
    const canvas=dialog.getByLabel(/^头像框定位画布/)
    await canvas.evaluate(el=>el.scrollIntoView({block:'center'}))
    const before=await scroll.evaluate(el=>el.scrollTop)
    const box=await canvas.boundingBox()
    assert.ok(box)
    await canvas.focus()
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2)
    await page.mouse.wheel(0, 85)
    await page.waitForFunction(start=>document.querySelector('[data-avatar-frame-editor-scroll]')!.scrollTop>start+10,before)
    await canvas.evaluate(el=>el.scrollIntoView({block:'center'}))
    const client=await context.newCDPSession(page)
    async function swipe(el:typeof canvas,direction:number) {
      const b=await el.boundingBox()
      assert.ok(b)
      const x=b.x+b.width/2, y=b.y+b.height/2
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
      for(let i=1;i<=8;i++) await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+direction*15*i}]})
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    }
    const touchBefore=await scroll.evaluate(el=>el.scrollTop)
    await swipe(canvas,-1)
    await page.waitForFunction(start=>document.querySelector('[data-avatar-frame-editor-scroll]')!.scrollTop>start+15,touchBefore)
    const afterDown=await scroll.evaluate(el=>el.scrollTop)
    const beforeUp=afterDown
    await swipe(canvas,1)
    await page.waitForFunction(start=>document.querySelector('[data-avatar-frame-editor-scroll]')!.scrollTop<start-15,beforeUp)
    assert.ok(afterDown>touchBefore)
    await dialog.getByRole('button',{name:'开启触屏拖动定位'}).click()
    assert.equal(await canvas.evaluate(el=>getComputedStyle(el).touchAction),'none')
    await dialog.getByRole('button',{name:'完成触屏定位，恢复滚动'}).click()
    assert.equal(await canvas.evaluate(el=>getComputedStyle(el).touchAction),'pan-y')
    await dialog.getByRole('button',{name:'保存头像框'}).scrollIntoViewIfNeeded()
    const save = await dialog.getByRole('button',{name:'保存头像框'}).boundingBox()
    assert.ok(save && save.y >= 0 && save.y + save.height <= 620)
    await dialog.getByRole('button',{name:'关闭',exact:true}).click()
    const creator = page.locator('[data-admin-frame-card="creator-frame"]')
    assert.equal(await creator.getByRole('button',{name:'删除',exact:true}).count(),0)
    await creator.getByRole('button',{name:'下架新购买'}).waitFor()
    assert.ok((await creator.textContent())?.includes('已拥有仍可用'))
    await creator.getByRole('button',{name:'编辑 / 定位'}).click()
    await dialog.getByLabel('原稿主图').waitFor()
    await dialog.getByLabel('发布成品 PNG').waitFor()
    assert.ok(await dialog.getByRole('button',{name:'更新原稿与发布图'}).isDisabled())
    await dialog.getByLabel(/^头像框定位画布/).waitFor()
    await dialog.getByRole('button',{name:'保存头像框'}).scrollIntoViewIfNeeded()
    console.log('Creator editor: published PNG upload and canvas reachable; listing controls keep ownership and do not offer hard delete')
    console.log('Official editor: focused-canvas wheel, touch pan both ways, positioning toggle, and reachable save')
  } finally { await browser.close() }
}
void run().catch(error=>{console.error(error);process.exitCode=1})
