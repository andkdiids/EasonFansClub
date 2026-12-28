import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'
const QA=process.env.WEB_UX_BROWSER_QA==='1'

test('showcase editor has its own viewport-limited scroll surface and reply opening does not mark seen',()=>{
  const source=readFileSync('components/BadgeCollectionPanel.tsx','utf8')
  assert.match(source,/badge-showcase-list/)
  assert.match(source,/createPortal\(content, document\.body\)/)
  const css=readFileSync('app/globals.css','utf8')
  assert.match(css,/\.badge-showcase-list\s*\{[^}]*min-height:0;[^}]*overflow-y:auto/)
  const notifications=readFileSync('app/notifications/NotificationsClient.tsx','utf8')
  assert.doesNotMatch(notifications,/if \(replyingKey !== itemKey\) void markRead\(item\)/)
  assert.match(notifications,/if \(accountRetiredRef\.current\) return\s*if \(!response\.ok\) throw new Error\(getReplyErrorMessage\(response\.status,data\)\)\s*setReplyDrafts[^\n]*\s*replyingKeyRef\.current = null\s*setReplyingKey\(null\)[\s\S]*?await markRead\(item\)/)
})

test('40 earned badges: portaled editor scrolls to last card and saves on PC and mobile', {skip:!QA, timeout:90000},async()=>{
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import {ShowcaseEditor} from './components/BadgeCollectionPanel'
    import {OverlayScrollBoundaries} from './components/layout/OverlayScrollBoundaries'
    const badges=Array.from({length:40},(_,i)=>({id:'b'+i,name:'Medal '+i,imageUrl:null,effectType:'NONE',isGrayed:false}))
    function Fixture(){const [open,setOpen]=useState(true),[ids,setIds]=useState(['b0']);return <><OverlayScrollBoundaries/><div style={{height:'1600px',transform:'translateZ(0)'}} id="profile"><button onClick={()=>setOpen(true)}>Open editor</button>{open?<ShowcaseEditor badges={badges} selectedIds={ids} onToggle={id=>setIds(old=>old.includes(id)?old.filter(x=>x!==id):old.length>=6?old:[...old,id])} onMove={()=>{}} onClose={()=>setOpen(false)} onSave={()=>{window.saved=ids;setOpen(false)}} saving={false}/>:null}</div></>}
    createRoot(document.getElementById('root')).render(<Fixture/>)
  `)
  const css=await productionCss()
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
        const context=await browser.newContext({viewport,hasTouch:viewport.width<400,isMobile:false,reducedMotion:'reduce'})
        try{
          await serveShell(context,css+bundle.css)
          const page=await context.newPage()
          await page.goto('http://post-qa.test/')
          await page.addScriptTag({content:'window.__name = fn => fn'})
          await page.addScriptTag({content:bundle.js})
          const dialog=page.getByRole('dialog',{name:'编辑荣誉橱窗'})
          const list=dialog.locator('.badge-showcase-list')
          await list.waitFor()
          await page.waitForFunction(()=>document.documentElement.hasAttribute('data-app-scroll-lock'))
          assert.equal(await dialog.evaluate(el=>el.parentElement?.parentElement===document.body),true)
          const box=await list.boundingBox()
          assert.ok(box)
          assert.ok(await list.evaluate(el=>el.scrollHeight>el.clientHeight+100))
          await page.mouse.move(box.x+box.width/2,box.y+Math.min(40,box.height/2))
          await page.mouse.wheel(0,2500)
          await page.waitForFunction(()=>document.querySelector('.badge-showcase-list')!.scrollTop>0)
          const last=dialog.getByRole('button',{name:/Medal 39/})
          for(let i=0;i<4;i++){await page.mouse.wheel(0,1500);await page.waitForTimeout(150)}
          const visible=await last.boundingBox()
          assert.ok(visible&&visible.y>=box.y-1&&visible.y+visible.height<=box.y+box.height+1)
          await last.click()
          await dialog.getByRole('button',{name:'保存橱窗',exact:true}).click()
          await dialog.waitFor({state:'hidden'})
          assert.deepEqual(await page.evaluate(()=>Reflect.get(window,'saved')),['b0','b39'])
          await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-app-scroll-lock'))
          assert.equal(await page.evaluate(()=>window.scrollY),0)
          console.info('SHOWCASE_REAL_SCROLL',engine.name(),viewport.width,viewport.height)
        }finally{await context.close()}
      }
    }finally{await browser.close()}
  }
})

test('direct reply opening, cancel and failure stay unread; successful exact reply then marks only its notice', {skip:!QA,timeout:90000},async()=>{
  const base={source:'personal',type:'REPLY',typeLabel:'回复',category:'replies',title:'Comment',content:'Fixture comment',createdAt:new Date().toISOString(),isRead:false,read:false,readAt:null,link:null,actorName:null,actorProfile:null,actorBadges:[],popup:false,sticky:false,replySourceKind:'daily-message',replyTarget:{kind:'daily-message',resourceId:'daily-one',parentId:'comment-one'}}
  const first={...base,id:'reply-first',replyPreview:'First comment'}
  const second={...base,id:'reply-second',replyPreview:'Other comment',createdAt:new Date(Date.now()-1000).toISOString(),replyTarget:{...base.replyTarget,parentId:'comment-two'}}
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import {NotificationsClient} from './app/notifications/NotificationsClient'
    createRoot(document.getElementById('root')).render(<NotificationsClient viewerId="reply-fixture" initialNotifications={${JSON.stringify([first,second])}} initialPagination={{page:1,pageSize:20,total:2,totalPages:1}} initialSnapshotAt={Date.now()}/>)
  `,new Map([[join(process.cwd(),'components/NotificationProvider.tsx'),`
    const summary={total:2,notifications:2,system:0,replies:2,likes:0,feedbackReplies:0,feedback:0,friendRequests:0,directMessages:0,messages:0,review:0}
    export function useNotificationSummary(){return {summary,summaryAvailable:true,updateSummary:()=>{},refresh:async()=>{}}}
  `]]))
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width:engine===chromium?1280:390,height:844}})
      await serveShell(context,bundle.css)
      const writes:string[]=[]
      let attempts=0
      await context.route('**/api/notifications?**',route=>route.fulfill({json:{notifications:[first,second],page:1,pageSize:20,total:2,totalPages:1}}))
      await context.route('**/api/notifications/reply-first/read',route=>{writes.push('read');return route.fulfill({json:{ok:true,readAt:new Date().toISOString()}})})
      await context.route('**/api/daily-messages/daily-one/comments',route=>{
        const body=route.request().postDataJSON()
        assert.equal(body.parentId,'comment-one')
        assert.equal(body.content,'a precise reply')
        writes.push('reply')
        return route.fulfill({status:++attempts===1?503:200,json:attempts===1?{message:'Fixture error'}:{ok:true}})
      })
      const page=await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      const target=page.locator('#notification-reply-first')
      const other=page.locator('#notification-reply-second')
      await target.locator('.is-unread').waitFor()
      await other.locator('.is-unread').waitFor()
      const before=await target.boundingBox()
      await target.getByRole('button',{name:'直接回复',exact:true}).click()
      await target.locator('textarea').waitFor()
      await target.locator('.is-unread').waitFor()
      assert.equal((await target.boundingBox())?.y,before?.y)
      assert.deepEqual(writes,[])
      await target.getByRole('button',{name:'取消',exact:true}).click()
      await target.locator('textarea').waitFor({state:'hidden'})
      assert.deepEqual(writes,[])
      await target.getByRole('button',{name:'直接回复',exact:true}).click()
      await target.locator('textarea').fill('a precise reply')
      await target.getByRole('button',{name:'发送',exact:true}).click()
      await target.getByText('Fixture error').waitFor()
      assert.equal(await target.locator('textarea').inputValue(),'a precise reply')
      await target.locator('.is-unread').waitFor()
      assert.deepEqual(writes,['reply'])
      await target.getByRole('button',{name:'发送',exact:true}).click()
      await page.getByRole('status').filter({hasText:'回复成功'}).waitFor()
      await target.locator('.is-read').waitFor()
      await other.locator('.is-unread').waitFor()
      assert.deepEqual(writes,['reply','reply','read'])
      await context.close()
      console.info('NOTIFICATION_REPLY_REAL_BROWSER',engine.name())
    }finally{await browser.close()}
  }
})
