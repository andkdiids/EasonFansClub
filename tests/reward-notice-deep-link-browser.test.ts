import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const fixture = `
import {createRoot} from 'react-dom/client'
import {NotificationsClient} from './app/notifications/NotificationsClient'
import {FriendDock} from './components/FriendDock'
import {NotificationProvider} from './components/NotificationProvider'
const seed=['a','b','list'].map((id,i)=>({id,source:'personal',type:i===1?'SYSTEM':'ACTIVITY',category:'system',title:'测试奖励 '+id,typeLabel:'系统通知',content:'合成测试数据',link:'/registration-fee?notice=reward'+(i===2?'':'&record='+id),key:'user-reward:'+id,read:false,isRead:false,readAt:null,createdAt:new Date().toISOString(),actorBadges:[]}))
createRoot(document.getElementById('root')).render(<NotificationProvider userId="owner" initialSummary={null}><NotificationsClient viewerId="owner" initialNotifications={seed} initialPagination={{page:1,pageSize:20,total:3,totalPages:1}} initialSnapshotAt={Date.now()}/><FriendDock currentUserId="owner" /></NotificationProvider>)
`
const growth={points:501,todayEarned:0,today:{complete:false,items:[],dateKey:'2026-12-15'},passive:{items:[]},week:{completedDays:0,totalDays:7,milestones:[]},newLife:{items:[],completedCount:0,total:0},rewardRules:[]}
test('actual notification card and keyboard entry open the owner history, not a profile; closing preserves notification list', {skip:process.env.REWARD_NOTICE_BROWSER_QA!=='1',timeout:150000},async()=>{
  const {js}=await buildFixtureBundle(fixture)
  const css=await productionCss()
  for(const [engine,width] of [[chromium,1280],[webkit,390]] as const) {
    const browser=await engine.launch()
    try {
      const ctx=await browser.newContext({viewport:{width,height:800}, reducedMotion:'no-preference',...(process.env.REWARD_NOTICE_QA_VIDEO?{recordVideo:{dir:process.env.REWARD_NOTICE_QA_VIDEO,size:{width,height:800}}}:{})})
      await serveShell(ctx,css)
      const calls:string[]=[]
      await ctx.route('**/api/**',async(route)=>{
        const u=new URL(route.request().url()); calls.push(route.request().method()+' '+u.pathname+u.search)
        const id=u.searchParams.get('record')
        const row=(id:string)=>({id,amount:74,sourceLabel:'系统活动奖励 '+id,description:'合成账户奖励',createdAt:'2025-01-01T11:00:00.000Z'})
        let body:unknown={ok:true}
        if(u.pathname==='/api/points/history') body={ok:true,data:{currentBalance:501,page:1,totalPages:1,focusRecordId:id,records:id?[...Array.from({length:5},(_,i)=>row('new'+i)),row(id),...Array.from({length:5},(_,i)=>row('old'+i))]:[row('today')]}}
        if(u.pathname==='/api/growth') body={ok:true,...growth,overview:growth}
        await route.fulfill({json:body})
      })
      const page=await ctx.newPage()
      page.setDefaultTimeout(6000)
      const errors:string[]=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:'window.WebSocket=class {static OPEN=1;readyState=0;close(){}};'})
      await page.addScriptTag({content:js})
      await page.locator('#notification-a article').click()
      await page.getByRole('dialog',{name:'挂号费记录'}).waitFor()
      const focused=page.locator('[data-reward-focus]')
      await focused.filter({hasText:'系统活动奖励 a'}).waitFor()
      await focused.locator('.fee-notice-coins i').first().waitFor({state:'attached'})
      assert.equal(await focused.locator('.fee-notice-coins i').count(),3)
      // In capture mode retain the whole life of the actual coin/highlight animation.
      if(process.env.REWARD_NOTICE_QA_VIDEO) await focused.evaluate(async el=>{await Promise.allSettled(el.getAnimations({subtree:true}).map(a=>a.finished))})
      assert.equal(await page.locator('.friend-dock[data-friend-dock-open]').count(),1)
      await page.getByRole('tab',{name:'今天只做一件事',selected:true,includeHidden:true}).waitFor({state:'attached'}).catch(e=>{throw Error(String(e)+' '+errors.join(';'))})
      await page.getByRole('button',{name:'关闭挂号费记录'}).click()
      await page.getByRole('button',{name:'关闭活跃症窗口'}).first().click()
      await page.locator('#notification-b article').focus()
      await page.keyboard.press('Enter')
      await focused.filter({hasText:'系统活动奖励 b'}).waitFor().catch(async e=>{throw Error(String(e)+' '+engine.name()+' '+JSON.stringify(calls)+' '+errors.join(';')+' focused: '+await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,180)))})
      await page.keyboard.press('Escape')
      await page.getByRole('button',{name:'关闭活跃症窗口'}).first().click()
      await page.locator('#notification-list article').click()
      await page.getByText('系统活动奖励 today',{exact:true}).waitFor()
      assert.equal(await focused.count(),0)
      assert.equal(new URL(page.url()).pathname,'/')
      assert.equal(calls.filter(x=>x.startsWith('GET /api/points/history?')).length,3)
      assert.equal(calls.filter(x=>x.includes('/a/read')).length,1)
      assert(!calls.some(x=>/(award|claim|settle|balance\/update)/.test(x)))
      assert.deepEqual(errors,[])
      await ctx.close()
    } finally { await browser.close() }
  }
})
