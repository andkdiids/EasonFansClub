import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type BrowserContext, type Page } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const enabled=process.env.NOTIFICATION_COMPACT_QA==='1'
const baseline=process.env.NOTIFICATION_COMPACT_BEFORE==='1'
const out=process.env.NOTIFICATION_COMPACT_OUT||join(process.cwd(),'artifacts/evidence/notification-compact-v2')
const created='2026-12-26T18:30:00.000Z'
type Row={id:string;[key:string]:unknown}
const base={source:'personal',type:'SYSTEM',typeLabel:'系统',category:'system',title:'系统消息',content:'通知内容摘要，查看详情了解完整内容。',createdAt:created,isRead:false,read:false,readAt:null,link:null,actorUid:null,actorName:null,actorAvatarUrl:null,actorProfile:null,actorBadges:[],popup:false,sticky:false}
const aggregate:Row={...base,id:'aggregate',type:'REVIEW',category:'review',typeLabel:'审核',key:'post-review-aggregate:v2',title:'新帖子待审核',content:'当前有 27 条帖子待审核',postReviewAggregate:true,pendingPostCount:27,postReviewUpdatedAt:'2026-12-26T19:00:00.000Z',link:'/admin/review?type=post',targetUrl:'/admin/review?type=post'}
const initialRows:Row[]=[aggregate,...Array.from({length:19},(_,i):Row=>{
  const id='n'+i
  const read=i%6===4
  const common={...base,id,createdAt:new Date(Date.parse(created)-(i+1)*60_000).toISOString(),isRead:read,read,readAt:read?created:null}
  if(i%5===0)return {...common,type:'REPLY',typeLabel:'回复',category:'reply',title:'你的动态有新回复',content:'关于这张唱片的分享，谢谢你的推荐。',actorUid:727,actorName:'小满',replyPreview:'关于这张唱片的分享，谢谢你的推荐。',replySourceKind:'daily-message',replyTarget:{kind:'daily-message',resourceId:'qa-daily',parentId:id},link:'/checkin?focus='+id}
  if(i%5===1)return {...common,type:'LIKE',typeLabel:'点赞',category:'like',title:'林小满赞了你的帖子',content:null,actorUid:728,actorName:'林小满',link:'/posts/qa'}
  if(i%5===2)return {...common,type:'FOLLOW',typeLabel:'关注',category:'application',title:'安安关注了你',content:null,actorUid:729,actorName:'安安',link:'/friends'}
  if(i%5===3)return {...common,type:'FEEDBACK',typeLabel:'反馈',category:'feedback',title:'反馈有新消息',content:'感谢你的反馈，已经收到。',link:'/feedback/qa'}
  return {...common,title:'社区通知',content:'今日处方已更新，祝你有好心情。'}
})]
function summary(rows:Row[]){
  const unread=rows.filter(x=>!x.readAt)
  const count=(category:string)=>unread.filter(x=>x.category===category).length
  return {total:unread.length,notifications:unread.length,system:count('system'),replies:count('reply'),likes:count('like'),feedback:count('feedback'),feedbackReplies:count('feedback'),friendRequests:count('application'),review:count('review'),messages:0,directMessages:0,wall:0,pendingPostCount:rows.some(x=>x.id==='aggregate')?27:0}
}
const entry=`
import { createRoot } from 'react-dom/client'
import { NotificationsClient } from './app/notifications/NotificationsClient'
import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
createRoot(document.getElementById('root')).render(<><OverlayScrollBoundaries/><div className="app-shell" data-notification-center-route={window.__baseline?undefined:true}><aside className="app-sidebar"/><div className="app-main-area"><header className="app-topbar">私家E院</header><div className="app-page-content"><main className={"site-page-main flat-page mx-auto max-w-7xl px-4 py-6 sm:px-5 sm:py-8 "+(window.__baseline?"":"notification-page")}><NotificationsClient key={window.__viewer} viewerId={window.__viewer} initialNotifications={window.__rows} initialPagination={{page:1,pageSize:20,total:window.__rows.length,totalPages:1}} canReview={window.__canReview} initialSnapshotAt={Date.now()} /></main></div></div><nav className="app-mobile-nav"><button>导航</button></nav><div className="friend-dock"><button className="friend-dock-toggle">活跃症</button></div></div></>)
`
const provider=`
import {useCallback,useState} from 'react'
export function useNotificationSummary(){
 const [summary,updateSummary]=useState(window.__summary)
 window.__updateNotificationSummary=updateSummary
 const refresh=useCallback(async()=>{const res=await fetch('/api/notifications/unread-summary');if(res.ok)updateSummary(await res.json())},[])
 return {summary,summaryAvailable:true,updateSummary,refresh}
}
`
const navigation=`
import {useMemo,useSyncExternalStore} from 'react'
for (const k of ['pushState','replaceState']) {const orig=window.history[k].bind(window.history);window.history[k]=(...args)=>{orig(...args);window.dispatchEvent(new Event('qa:history'))}}
const subscribe=cb=>{window.addEventListener('qa:history',cb);window.addEventListener('popstate',cb);return()=>{window.removeEventListener('qa:history',cb);window.removeEventListener('popstate',cb)}}
const snap=()=>window.location.search
export function useSearchParams(){const s=useSyncExternalStore(subscribe,snap,()=> '');return useMemo(()=>new URLSearchParams(s),[s])}
export function usePathname(){return window.location.pathname}
export function useRouter(){return useMemo(()=>({push:href=>window.location.assign(href),replace:href=>window.history.replaceState(null,'',href),back:()=>window.history.back(),forward:()=>window.history.forward(),refresh:()=>{},prefetch:()=>{}}),[])}
export function useParams(){return {}}
export function useSelectedLayoutSegment(){return null}
`
async function fixture(context:BrowserContext,css:string,js:string,theme:string,seed:Row[],canReview=true){
 let rows=seed.map(x=>({...x}))
 const writes:string[]=[]
 const queries:string[]=[]
 let fail=false
 let replyAttempts=0
 await context.route('**/*',route=>route.abort())
 await context.route('http://post-qa.test/notifications**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+theme+'"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id=root></div></body></html>'}))
 await context.route('**/api/notifications?**',route=>{
   const url=new URL(route.request().url())
   queries.push(url.searchParams.get('order')||'default')
   if(fail)return route.fulfill({status:503,json:{message:'Fixture list failure'}})
   const category=url.searchParams.get('category')
   const found=rows.filter(x=>!category||category==='all'||x.category===category)
   const p=Math.max(1,Math.min(Number(url.searchParams.get('page')||'1'),Math.ceil(found.length/20)||1))
   return route.fulfill({json:{notifications:found.slice((p-1)*20,p*20),page:p,pageSize:20,total:found.length,totalPages:Math.ceil(found.length/20)||1}})
 })
 await context.route('**/api/notifications/unread-summary',route=>route.fulfill({json:summary(rows)}))
 await context.route('http://post-qa.test/admin/review?**',route=>route.fulfill({contentType:'text/html',body:'<html><body>Isolated review destination</body></html>'}))
 await context.route('**/api/notifications/*/read',route=>{
   const id=new URL(route.request().url()).pathname.split('/')[3]
   writes.push('read:'+id)
   const readAt=new Date().toISOString()
   rows=rows.map(x=>x.id===id?{...x,readAt,isRead:true,read:true}:x)
   return route.fulfill({json:{ok:true,readAt}})
 })
 await context.route('**/api/daily-messages/qa-daily/comments',route=>{
   writes.push('reply:'+route.request().postDataJSON().parentId)
   return route.fulfill({status:++replyAttempts===1?503:200,json:replyAttempts===1?{message:'Fixture reply failure'}:{ok:true}})
 })
 await context.route('**/api/notifications',route=>{
   if(route.request().method()!=='DELETE')return route.fulfill({status:400,json:{}})
   const input=route.request().postDataJSON()
   writes.push(input.all?'clear-all':'clear:'+input.ids?.join(','))
   rows=rows.filter(x=>x.id==='aggregate'||(!input.all&&!input.ids?.includes(x.id)))
   return route.fulfill({json:{ok:true,preservedPostReviewAggregate:true,systemIds:[],unreadCount:summary(rows).total}})
 })
 await context.route('**/api/notifications/read-all**',route=>{
   const category=new URL(route.request().url()).searchParams.get('category')
   writes.push('read-all:'+String(category||'all'))
   rows=rows.map(x=>!category||x.category===category?{...x,readAt:created,isRead:true,read:true}:x)
   return route.fulfill({json:{ok:true}})
 })
 const page=await context.newPage()
 await page.goto('http://post-qa.test/notifications')
 await page.evaluate(({seed,counts,before,review})=>Object.assign(window,{__rows:seed,__summary:counts,__baseline:before,__viewer:review?'qa-admin':'qa-user',__canReview:review}),{seed,counts:summary(seed),before:baseline,review:canReview})
 await page.addScriptTag({content:'window.__name = fn=>fn'})
 await page.addScriptTag({content:js})
 await page.locator('.notification-list-item').first().waitFor()
 return {page,writes,queries,setRows:(next:Row[])=>{rows=next},failNext:()=>{fail=true},restoreNetwork:()=>{fail=false},getRows:()=>rows}
}
async function measure(page:Page){
 return page.evaluate(()=>{
   const tabs=document.querySelector('.notification-sticky-tools,.notification-category-tabs')!.getBoundingClientRect()
   const center=document.querySelector('.notification-center')!.getBoundingClientRect()
   const header=document.querySelector('.notification-center > :first-child')!.getBoundingClientRect()
   const rows=Array.from(document.querySelectorAll('.notification-list-item')).map(el=>el.getBoundingClientRect())
   const mobile=window.innerWidth<768
   const bottom=mobile?document.querySelector('.app-mobile-nav')!.getBoundingClientRect().top:window.innerHeight
   return {header:Math.round(header.height),width:Math.round(center.width),tabsBottom:Math.round(tabs.bottom),rows:rows.map(r=>Math.round(r.height)),visible:rows.filter(r=>r.top>=tabs.bottom-0.5&&r.bottom<=bottom+0.5).length,overflow:document.documentElement.scrollWidth>window.innerWidth,viewport:window.innerWidth}
 })
}
test('notification compact same-content browser density, themes and responsive layout',{skip:!enabled,timeout:150_000},async()=>{
 const [css,bundle]=await Promise.all([productionCss(),buildFixtureBundle(entry,new Map([
   [join(process.cwd(),'components/NotificationProvider.tsx'),provider],
   [join(process.cwd(),'tests/fixtures/next-navigation-stub.ts'),navigation],
 ]))])
 await mkdir(out,{recursive:true})
 const metrics:Record<string,Awaited<ReturnType<typeof measure>>>={}
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch()
  try{
   for(const width of [320,390,1280])for(const theme of ['day','midnight']){
    const context=await browser.newContext({viewport:{width,height:844},deviceScaleFactor:1,hasTouch:width<768})
    try{
     const {page}=await fixture(context,css+'\n'+bundle.css,bundle.js,theme,initialRows)
     await page.locator('.notification-list-item').last().waitFor()
     const key=engine.name()+'-'+width+'-'+theme
     const m=await measure(page)
     metrics[key]=m
     await page.screenshot({path:join(out,(baseline?'before-':'after-')+key+'.png')})
     console.info(baseline?'BEFORE':'AFTER',key,JSON.stringify(m))
     if(!baseline){
       assert.equal(m.overflow,false,key)
       assert.ok(m.width<=1080,key)
       assert.ok(m.header<=84,key+' header')
       assert.ok(m.visible>=6,key+' visible rows')
       assert.ok(m.rows.every(height=>height>=(width<768?64:56)&&height<=(width<768?88:76)),key+' ordinary row geometry')
       assert.equal(await page.locator('.friend-dock .friend-dock-toggle').isVisible(),false,key+' floating launcher cannot obscure actions')
       assert.equal(await page.getByRole('button',{name:'打开活跃症窗口'}).isVisible(),true,key+' relocated shortcut remains reachable')
     }
    }finally{await context.close()}
   }
  }finally{await browser.close()}
 }
 await writeFile(join(out,(baseline?'before':'after')+'-metrics.json'),JSON.stringify(metrics,null,2))
})
async function waitRows(page:Page, count:number){
 await page.waitForFunction(n=>document.querySelectorAll('.notification-list-item').length===n,count)
}
async function realtime(page:Page, counts?:ReturnType<typeof summary>){
 await page.evaluate(value=>{
   if(value)(Reflect.get(window,'__updateNotificationSummary') as (v:unknown)=>void)(value)
   window.dispatchEvent(new CustomEvent('realtime:event',{detail:{type:'unread-summary',source:'ws',changed:['notification']}}))
 },counts)
}
test('notification compact review protection, same-row reply, adjacent-page receipt, failures and isolated account',{skip:!enabled||baseline,timeout:150_000},async()=>{
 const [css,bundle]=await Promise.all([productionCss(),buildFixtureBundle(entry,new Map([
   [join(process.cwd(),'components/NotificationProvider.tsx'),provider],
   [join(process.cwd(),'tests/fixtures/next-navigation-stub.ts'),navigation],
 ]))])
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch()
  try{
   const context=await browser.newContext({viewport:{width:engine===chromium?1280:390,height:844},hasTouch:engine===webkit})
   try{
    const {page,writes,queries,setRows,getRows,failNext,restoreNetwork}=await fixture(context,css+'\n'+bundle.css,bundle.js,'midnight',initialRows)
    const aggregate=page.locator('#notification-aggregate')
    await page.getByRole('button',{name:'打开活跃症窗口'}).evaluate(el=>{
      window.addEventListener('friend-dock:open',()=>Reflect.set(window,'__dockOpened',true),{once:true})
      ;(el as HTMLElement).click()
    })
    assert.equal(await page.evaluate(()=>Reflect.get(window,'__dockOpened')),true)
    assert.equal(await aggregate.getByRole('heading',{name:'新帖子待审核'}).count(),1)
    assert.equal(await aggregate.getByText('当前有 27 条帖子待审核',{exact:true}).count(),1)
    assert.equal(await aggregate.getByRole('button',{name:'清除这条通知'}).count(),0)
    await page.getByRole('button',{name:'审核 1',exact:true}).click()
    await waitRows(page,1)
    assert.equal(await aggregate.getByRole('link',{name:'前往审核 →',exact:true}).getAttribute('href'),'/admin/review?type=post')
    await aggregate.getByRole('button',{name:'标记已读'}).click()
    await aggregate.locator('.is-read').waitFor()
    assert.equal(await aggregate.getByRole('button',{name:'标记已读'}).count(),0)
    assert.equal(await aggregate.getByText('当前有 27 条帖子待审核').count(),1)
    await page.getByRole('button',{name:'审核 0',exact:true}).waitFor()
    assert.deepEqual(writes,['read:aggregate'])
    await page.getByRole('button',{name:/^全部 \d+$/}).click()
    await waitRows(page,20)
    const target=page.locator('#notification-n15')
    await target.scrollIntoViewIfNeeded()
    const priorY=(await target.boundingBox())!.y
    await target.getByRole('button',{name:'直接回复'}).click()
    await target.locator('textarea').fill('保留正在编辑的内容')
    assert.equal(await target.locator('.is-unread').count(),1)
    assert.ok(Math.abs((await target.boundingBox())!.y-priorY)<3)
    await target.getByRole('button',{name:'发送',exact:true}).click()
    await target.getByText('Fixture reply failure').waitFor()
    assert.equal(await target.locator('textarea').inputValue(),'保留正在编辑的内容')
    assert.equal(await target.locator('.is-unread').count(),1)
    const arrivals=Array.from({length:6},(_,i)=>({...base,id:'arrived'+i,title:'新增通知'+i,createdAt:new Date(Date.parse(created)+i*60_000).toISOString()}))
    const nextRows=[...arrivals,...getRows()]
    setRows(nextRows)
    await realtime(page,summary(nextRows))
    await page.locator('#notification-arrived0').waitFor()
    await target.locator('textarea').waitFor()
    assert.equal(await target.locator('textarea').inputValue(),'保留正在编辑的内容','draft survives actual adjacent-page push-out')
    assert.ok(await target.locator('.is-unread').count())
    await target.getByRole('button',{name:'发送',exact:true}).click()
    await target.getByText('回复成功').waitFor()
    await target.locator('.is-read').waitFor()
    assert.ok(writes.includes('read:n15'))
    assert.equal(writes.filter(x=>x==='read:n15').length,1)
    assert.ok(queries.every(order=>order==='time'),'all notification reads share the Web time ordering')
    const ordinary=page.locator('#notification-n0')
    await ordinary.getByRole('button',{name:'清除这条通知'}).click()
    await page.getByRole('button',{name:'确认清除',exact:true}).click()
    await ordinary.waitFor({state:'detached'})
    assert.ok(writes.includes('clear:n0'))
    failNext()
    await realtime(page)
    await page.getByText('Fixture list failure').waitFor()
    assert.equal(await aggregate.count(),1,'transient failure keeps valid aggregate')
    restoreNetwork()
    await page.getByRole('button',{name:'重新加载'}).click()
    await page.getByText('Fixture list failure').waitFor({state:'detached'})
    await page.getByRole('button',{name:'清除通知',exact:true}).click()
    await page.getByRole('button',{name:'确认全部清除',exact:true}).click()
    await waitRows(page,1)
    assert.equal(await aggregate.count(),1)
    assert.equal(await aggregate.getByText('当前有 27 条帖子待审核').count(),1)
    assert.deepEqual(getRows().map(x=>x.id),['aggregate'])
    const reUnread={...aggregateRowForTest(),readAt:null,isRead:false,read:false,createdAt:new Date(Date.parse(created)+3_600_000).toISOString()}
    setRows([reUnread])
    await realtime(page,summary([reUnread]))
    await aggregate.locator('.is-unread').waitFor()
    assert.equal(await aggregate.getByText('当前有 27 条帖子待审核').count(),1)
    await page.getByRole('button',{name:'审核 1',exact:true}).click()
    await aggregate.getByRole('link',{name:'前往审核 →',exact:true}).click()
    await page.waitForURL('**/admin/review?type=post')
    console.info('INTERACTION PASS',engine.name(),JSON.stringify({writes,queries:queries.length}))
   }finally{await context.close()}
   const other=await browser.newContext({viewport:{width:390,height:844}})
   try{
    const {page}=await fixture(other,css+'\n'+bundle.css,bundle.js,'day',initialRows.filter(x=>x.category!=='review'),false)
    assert.equal(await page.getByRole('button',{name:/^审核 /}).count(),0)
    assert.equal(await page.locator('#notification-aggregate').count(),0)
    await page.evaluate(()=>window.dispatchEvent(new Event('ecfc:account-view-invalidated')))
    await page.waitForFunction(()=>document.querySelectorAll('.notification-list-item').length===0)
   }finally{await other.close()}
  }finally{await browser.close()}
 }
})
function aggregateRowForTest(){return aggregate}