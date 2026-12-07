import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

test('quick relation actions preserve row navigation, handle concurrent targets and roll back failure', { skip: process.env.PROFILE_QA !== '1', timeout: 120000 }, async () => {
  const bundle = await buildFixtureBundle(
    "import {createElement as e} from 'react';import {createRoot} from 'react-dom/client';import {QuickConnectionAction as A} from './components/QuickConnectionAction';import {FriendFollowButton as B} from './components/FriendFollowButton';import {ConnectionTabs as T} from './components/ConnectionTabs';" +
    "createRoot(document.getElementById('root')).render(e('main',null,e(T,{base:'/connections',kind:'followers',initialCounts:{following:8,followers:3},ownViewerId:'fixture'}),e('ul',null,['甲','乙'].map((name,i)=>e('li',{key:i},e('a',{href:'/user/'+i},name),e(A,{viewerId:'fixture',targetId:'target-'+i,targetName:name,initialRelation:'FOLLOW_BACK'}))),e('section',{'aria-label':'同步入口'},e(B,{viewerId:'fixture',userId:'target-0',initialFollowed:false})),e('section',{'aria-label':'其他账号'},e(B,{viewerId:'other-fixture',userId:'target-0',initialFollowed:false})))))"
  )
  const css = await productionCss()
  for (const [label, engine, width] of [['desktop', chromium, 1280], ['mobile', webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 820 } })
      await serveShell(context, css)
      const page = await context.newPage()
      await page.route('**/user/0', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>fixture profile</h1>' }))
      let countCalls = 0
      await page.route('**/api/friends/connection-counts', route => {
        countCalls++
        assert.equal(route.request().method(), 'GET')
        return route.fulfill({json:countCalls === 1
          ? {viewerId:'fixture',following:12,followers:3}
          : {viewerId:'other-fixture',following:99,followers:99}})
      })
      const seen: string[] = []
      let release = () => {}
      const gate = new Promise<void>(resolve => { release = resolve })
      await page.route('**/api/friends/*/follow', async route => {
        const req = route.request()
        const path = new URL(req.url()).pathname
        seen.push(req.method() + ' ' + path)
        if (req.method() === 'DELETE') return route.fulfill({json:{ok:true,followed:false}})
        if (path.includes('target-1')) return route.fulfill({status:403,json:{ok:false,message:'当前无法关注'}})
        await gate
        return route.fulfill({json:{ok:true,followed:true,relation:'MUTUAL'}})
      })
      await page.goto('http://post-qa.test/')
      await page.evaluate(() => { document.body.innerHTML = '<main id="root"></main>' })
      await page.addScriptTag({content:bundle.js})
      const first = page.getByRole('button',{name:'回关：甲'})
      const second = page.getByRole('button',{name:'回关：乙'})
      assert.equal(await first.locator('xpath=ancestor::a').count(),0)
      await first.click()
      const mutual = page.getByRole('button',{name:'已互关：甲'})
      await mutual.waitFor()
      assert.equal(await mutual.isDisabled(),true)
      const duplicate = page.getByRole('region',{name:'同步入口'})
      const otherViewer = page.getByRole('region',{name:'其他账号'})
      await duplicate.getByRole('button',{name:'关注',exact:true}).click()
      assert.equal(seen.length, 1, 'another entry point cannot submit the pending relation')
      await second.click()
      await page.getByRole('alert').getByText('当前无法关注').waitFor()
      assert.equal(await second.isEnabled(),true)
      release()
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent?.trim()==='已互关'&&!b.disabled))
      assert.equal(page.url(),'http://post-qa.test/')
      await duplicate.getByRole('button',{name:'取消关注',exact:true}).waitFor()
      await page.getByRole('link',{name:'关注 12',exact:true}).waitFor()
      assert.equal(await otherViewer.getByRole('button',{name:'关注',exact:true}).count(),1)
      assert.equal(seen.length,2)
      await mutual.click()
      await page.getByRole('button',{name:'取消',exact:true}).click()
      assert.equal(seen.length,2)
      await mutual.click()
      const updatedCounts = page.waitForResponse('**/api/friends/connection-counts')
      await page.getByRole('dialog').getByRole('button',{name:'取消关注',exact:true}).click()
      await first.waitFor()
      await updatedCounts.then(r=>r.finished())
      assert.equal(await page.getByRole('link',{name:'关注 99',exact:true}).count(),0)
      assert.deepEqual(seen,['POST /api/friends/target-0/follow','POST /api/friends/target-1/follow','DELETE /api/friends/target-0/follow'])
      const out = process.env.PROFILE_QA_OUTPUT
      if (out) { await mkdir(out,{recursive:true}); await page.screenshot({path:join(out,'quick-follow-'+label+'.png')}) }
      await page.getByRole('link',{name:'甲',exact:true}).click()
      await page.waitForURL('**/user/0')
      await context.close()
    } finally { await browser.close() }
  }
})
