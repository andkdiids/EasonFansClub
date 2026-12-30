import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const enabled = process.env.USER_REWARD_BATCH_BROWSER_QA === '1'
test('actual reward manager: search across keywords, confirm once, recover exact retry and isolate operator', { skip: !enabled, timeout: 90000 }, async () => {
  const history={items:[],page:1,pageSize:20,total:0,totalPages:1}
  const bundle=await buildFixtureBundle(`
    import React from 'react'; import { createRoot } from 'react-dom/client'
    import { UserRewardManager } from '@/app/admin/user-rewards/UserRewardManager'
    const p = new URLSearchParams(location.search);const operatorId=p.get('operator')||'qa-admin'
    createRoot(document.getElementById('root')!).render(<UserRewardManager key={operatorId} operatorId={operatorId} operators={[]} initialHistory={${JSON.stringify(history)}} />)
  `)
  const css=await productionCss()
  const browser=await chromium.launch({headless:true})
  try {
    for(const width of [390,1280]){
      const context=await browser.newContext({viewport:{width,height:844}})
      const a={id:'qa-a',uid:10001,username:'first',nickname:'Alpha',displayName:'Alpha',email:null,phone:null,avatarUrl:null,experience:10,points:100}
      const b={...a,id:'qa-b',uid:10002,username:'second',nickname:'Beta',displayName:'Beta'}
      const bodies: Record<string,unknown>[]=[]
      await serveShell(context,css+bundle.css)
      await context.route('http://post-qa.test/?operator=*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+bundle.css+'</style></head><body><div id="root"></div></body></html>'}))
      await context.route('**/api/admin/user-rewards/users?*',route=>route.fulfill({json:{users:new URL(route.request().url()).searchParams.get('q')==='first'?[a]:[b]}}))
      await context.route('**/api/admin/user-rewards?*',route=>route.fulfill({json:history}))
      await context.route('**/api/admin/user-rewards/batch',async route=>{
        const body=route.request().postDataJSON() as Record<string,unknown>; bodies.push(body)
        if(bodies.length===1) return route.fulfill({status:503,json:{code:'BATCH_CONFIRMATION_REQUIRED',message:'暂未确认'}})
        return route.fulfill({json:{ok:true,batchId:body.batchId,count:2,rewards:[a,b].map(u=>({userId:u.id,experienceAmount:body.experienceAmount,registrationFeeAmount:body.registrationFeeAmount}))}})
      })
      const page=await context.newPage()
      const mount=async(url:string)=>{await page.goto(url);await page.addScriptTag({content:bundle.js});await page.getByRole('heading',{name:'用户奖励',exact:true}).waitFor()}
      await mount('http://post-qa.test/')
      const search=page.getByPlaceholder('昵称 / 登录账号 / 用户 ID / UID / 手机号 / 邮箱')
      await search.fill('first');await page.getByRole('button',{name:'搜索用户',exact:true}).click()
      await page.getByRole('checkbox',{name:'勾选 Alpha UID 10001'}).check()
      await search.fill('second');await page.getByRole('button',{name:'搜索用户',exact:true}).click()
      await page.getByRole('button',{name:'全选当前结果'}).click()
      await page.getByText('已勾选 2/30 人',{exact:true}).waitFor()
      const inputs=page.locator('input[type=number]')
      await inputs.nth(0).fill('27');await inputs.nth(1).fill('74')
      await page.locator('textarea').fill('isolated batch QA')
      await page.getByRole('button',{name:'发放奖励（2 人）'}).click()
      const dialog=page.getByRole('dialog')
      await dialog.getByText('合计挂号费：148',{exact:false}).waitFor()
      assert.equal(bodies.length,0)
      await dialog.getByRole('button',{name:'取消',exact:true}).click()
      assert.equal(await dialog.count(),0)
      await page.getByRole('button',{name:'发放奖励（2 人）'}).click()
      await dialog.getByRole('button',{name:'确认发放',exact:true}).click()
      await dialog.getByRole('alert').waitFor()
      assert.equal(bodies.length,1)
      await dialog.getByRole('button',{name:'稍后确认'}).click()
      await page.getByRole('button',{name:'继续确认原批次'}).waitFor()
      await mount('http://post-qa.test/?operator=qa-other')
      assert.equal(await page.getByRole('dialog').count(),0)
      await mount('http://post-qa.test/?operator=qa-admin')
      await dialog.getByRole('button',{name:'确认原批次'}).click()
      await page.getByText('奖励发放成功，共 2 位用户',{exact:true}).waitFor()
      assert.equal(bodies.length,2);assert.deepEqual(bodies[0],bodies[1])
      assert.deepEqual(bodies[0].userIds,['qa-a','qa-b']);assert.equal(bodies[0].registrationFeeAmount,74)
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('ecfc:user-reward-batch:qa-admin')),null)
      await context.close()
    }
  } finally { await browser.close() }
})
