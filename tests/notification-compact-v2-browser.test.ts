import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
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
createRoot(document.getElementById('root')).render(<><OverlayScrollBoundaries/><div className="app-shell" data-notification-center-route={window.__baseline?undefined:true}><aside className="app-sidebar"/><div className="app-main-area"><header className="app-topbar">私家E院</header><div className="app-page-content"><main className={"site-page-main flat-page mx-auto max-w-7xl px-4 py-6 sm:px-5 sm:py-8 "+(window.__baseline?"":"notification-page")}><NotificationsClient key={window.__viewer} viewerId={window.__viewer} initialNotifications={window.__rows} initialPagination={{page:1,pageSize:20,total:window.__total,totalPages:Math.max(1,Math.ceil(window.__total/20))}} canReview={window.__canReview} initialSnapshotAt={Date.now()} /></main></div></div><nav className="app-mobile-nav"><button>导航</button></nav><div className="friend-dock"><button className="friend-dock-toggle">活跃症</button></div></div></>)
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
function rankRows(rows:Row[],order='default'){return [...rows].sort((a,b)=>(order==='time'?0:Number(Boolean(a.readAt))-Number(Boolean(b.readAt)))||Date.parse(String(b.createdAt))-Date.parse(String(a.createdAt))||String(a.source).localeCompare(String(b.source))||a.id.localeCompare(b.id))}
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
   const found=rankRows(rows.filter(x=>!category||category==='all'||x.category===category),url.searchParams.get('order')||'default')
   const p=Math.max(1,Math.min(Number(url.searchParams.get('page')||'1'),Math.ceil(found.length/20)||1))
   return route.fulfill({json:{notifications:found.slice((p-1)*20,p*20),page:p,pageSize:20,total:found.length,totalPages:Math.ceil(found.length/20)||1}})
 })
 await context.route('**/api/notifications/unread-summary',route=>route.fulfill({json:summary(rows)}))
 await context.route('**/api/avatar-frames/equipped?**',route=>route.fulfill({json:{frames:{'728':{frameId:'fixture-frame',name:'QA avatar frame',imageUrl:'/qa-frame.svg',avatarScale:1,avatarOffsetX:0,avatarOffsetY:0,frameScale:1,effects:null}}}}))
 await context.route('**/qa-frame.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="59" fill="none" stroke="#db9d31" stroke-width="8"/></svg>'}))
 await context.route('**/qa-avatar.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#7589a9"/><circle cx="64" cy="47" r="24" fill="#f0e3cc"/><path d="M15 120 Q64 53 113 120" fill="#334458"/></svg>'}))
 await context.route('**/api/daily-message-comments/centered-reply/like',route=>{
   const liked=route.request().method()==='POST'
   writes.push(liked?'like:centered-reply':'unlike:centered-reply')
   return route.fulfill({json:{isLiked:liked,likeCount:liked?4:3}})
 })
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
 await page.evaluate(({seed,counts,before,review})=>Object.assign(window,{__rows:seed.slice(0,20),__total:seed.length,__summary:counts,__baseline:before,__viewer:review?'qa-admin':'qa-user',__canReview:review}),{seed:rankRows(seed,baseline?'time':'default'),counts:summary(seed),before:baseline,review:canReview})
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
       const labels=await page.locator('.notification-meta-actions .notification-smart-entry,.notification-meta-actions .notification-quick-reply').allTextContents()
       assert.ok(labels.length>0&&labels.every(label=>!label.includes('→')),key+' uniform text-only actions')
       assert.equal(m.overflow,false,key)
       assert.ok(m.width<=1080,key)
       assert.ok(m.header<=84,key+' header')
       assert.ok(m.visible>=6,key+' visible rows')
       assert.ok(m.rows.every(height=>height>=(width<768?64:56)&&height<=(width<768?104:88)),key+' ordinary row geometry')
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
    assert.equal(await aggregate.getByRole('link',{name:'前往审核',exact:true}).getAttribute('href'),'/admin/review?type=post')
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
    await page.getByRole('status').filter({hasText:'回复成功'}).waitFor()
    await target.waitFor({state:'detached'})
    assert.ok(writes.includes('read:n15'))
    assert.equal(writes.filter(x=>x==='read:n15').length,1)
    assert.ok(queries.every(order=>order==='default'),'Web uses global unread-first ranking')
    const ordinary=page.locator('#notification-n0')
    await ordinary.getByRole('button',{name:'清除这条通知'}).click()
    await page.getByRole('button',{name:'确认清除',exact:true}).click()
    await ordinary.waitFor({state:'detached'})
    assert.ok(writes.includes('clear:n0'))
    failNext()
    await realtime(page)
    await page.getByText('Fixture list failure').waitFor()
    assert.ok(await page.locator('.notification-feed-row').count()>0,'transient failure keeps the last valid page')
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
    await aggregate.getByRole('link',{name:'前往审核',exact:true}).click()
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
const centeredRows:Row[]=[
 aggregate,
 {...base,id:'centered-like',type:'LIKE',category:'like',typeLabel:'点赞',title:'听见月光就想起那年演唱会的陈小满和另外150位院友赞了你的帖子',actorUid:728,actorName:'听见月光就想起那年演唱会的陈小满',actorAvatarUrl:'/qa-avatar.svg',content:null,link:'/posts/qa'},
 {...base,id:'centered-like-read',type:'LIKE',category:'like',typeLabel:'点赞',title:'陈小满赞了你的帖子',actorUid:728,actorName:'陈小满',actorAvatarUrl:'/qa-avatar.svg',content:null,readAt:created,isRead:true,read:true,link:'/posts/qa'},
 {...base,id:'centered-reply',type:'REPLY',category:'reply',typeLabel:'回复',title:'你的动态有新回复',content:'谢谢你的推荐，这首歌以前听了很多遍，今天又听到还是很开心。',actorUid:727,actorName:'听见月光就想起那年演唱会的陈小满',replyPreview:'谢谢你的推荐，这首歌以前听了很多遍，今天又听到还是很开心。',replySourceKind:'daily-message',replyTarget:{kind:'daily-message',resourceId:'qa-daily',parentId:'centered-reply'},replyLikeTargetId:'centered-reply',replyLikeState:{liked:false,likeCount:3},link:'/checkin?focus=centered-reply'},
 {...base,id:'centered-system',title:'系统更新通知',content:'此次社区功能更新的可用范围和详细说明，请点击查看完整通知。'},
 ...initialRows.slice(1,16).map(row=>({...row,createdAt:new Date(Date.parse(String(row.createdAt))-86400000).toISOString()})),
]
for(let i=0,n=665-centeredRows.filter(row=>!row.readAt).length;i<n;i++){
 const category=['like','reply','application','feedback','system'][i%5]
 centeredRows.push({...base,id:'centered-old-'+i,category,type:category==='like'?'LIKE':category==='reply'?'REPLY':category==='application'?'FOLLOW':'SYSTEM',title:'早前的合成通知 '+i,createdAt:new Date(Date.parse(created)-86400000-i*60000).toISOString()})
}

async function measureCentered(page:Page){
 return page.evaluate(()=>{
  const get=(el:Element|null)=>{if(!el)throw new Error('missing layout node');const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,centerY:r.y+r.height/2}}
  const visibleGlyphBounds=(el:Element)=>{
    const rects:{top:number;bottom:number;center:number}[]=[]
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      if(!node.textContent?.trim()||node.parentElement?.closest('svg'))continue
      const range=document.createRange();range.selectNodeContents(node);const r=range.getBoundingClientRect()
      if(r.width>0&&r.height>0)rects.push({top:r.top,bottom:r.bottom,center:(r.top+r.bottom)/2})
    }
    for(const svg of el.querySelectorAll('svg')){
      const bounds=svg.getBBox(),matrix=svg.getScreenCTM()
      if(matrix){const top=new DOMPoint(bounds.x,bounds.y).matrixTransform(matrix).y,bottom=new DOMPoint(bounds.x,bounds.y+bounds.height).matrixTransform(matrix).y;rects.push({top,bottom,center:(top+bottom)/2})}
    }
    return rects
  }
  const visibleGlyphCenters=(el:Element)=>visibleGlyphBounds(el).map(r=>r.center)
  const rows=Array.from(document.querySelectorAll<HTMLElement>('.notification-list-item')).filter(row=>['notification-aggregate','notification-centered-like','notification-centered-like-read','notification-centered-reply','notification-centered-system'].includes(row.parentElement?.id||'')).map(row=>{
    const message=row.querySelector('.notification-message')!,meta=row.querySelector('.notification-meta')!,title=row.querySelector('.notification-title')!,pair=row.querySelector('.notification-action-pair')!,avatar=row.querySelector('.notification-avatar')!
    const bounds=get(row),m=get(message),t=get(meta),a=get(avatar),p=get(pair),h=get(title)
    const lineCounts=new Map<number,number>()
    let firstTextCenter:number|null=null,firstTextTop:number|null=null
    const walker=document.createTreeWalker(title,NodeFilter.SHOW_TEXT)
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      if (node.parentElement?.closest('.notification-source-label')) continue
      const value=node.textContent||''
      for(let i=0;i<value.length;i++){
       if(/\s/.test(value[i]))continue
       const range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1)
       const rect=range.getBoundingClientRect()
       if(rect.width>0&&rect.top<h.bottom-.5&&rect.bottom>h.y+.5){
        if(firstTextCenter===null){firstTextCenter=(rect.top+rect.bottom)/2;firstTextTop=rect.top}
        const key=Math.round(rect.top)
        lineCounts.set(key,(lineCounts.get(key)||0)+1)
       }
      }
    }
    return {id:row.parentElement?.id,box:bounds,message:m,meta:t,avatar:a,actions:p,body:get(row.querySelector('.notification-content')),right:get(row.querySelector('.notification-right-actions')),primary:get(row.querySelector('.notification-meta-actions')),primaryButtons:Array.from(row.querySelectorAll('.notification-right-actions :is(a,button)')).map(get),typeLabel:get(row.querySelector('.notification-title > .notification-source-label')),firstTextCenter,firstTextTop,visibleBottom:Math.max(...visibleGlyphBounds(row.querySelector('.notification-time')!).map(r=>r.bottom),...visibleGlyphBounds(row.querySelector('.notification-right-actions')!).map(r=>r.bottom)),time:get(row.querySelector('.notification-time')),timeGlyphs:visibleGlyphCenters(row.querySelector('.notification-time')!),actionGlyphs:visibleGlyphCenters(row.querySelector('.notification-right-actions')!),title:h,lines:[...lineCounts.values()],paddingTop:Math.min(m.y,t.y,a.y,get(row.querySelector('.notification-right-actions')).y)-bounds.y,paddingBottom:bounds.bottom-Math.max(m.bottom,t.bottom,a.bottom,get(row.querySelector('.notification-right-actions')).bottom)}
  })
  const tabs=get(document.querySelector('.notification-category-tabs'))
  const dock=get(document.querySelector('.notification-dock-shortcut'))
  const header=get(document.querySelector('.notification-header-bar'))
  return {rows,tabs,dock,header,overflow:document.documentElement.scrollWidth>innerWidth}
 })
}

test('notification centered mobile rows, 665 unread, narrow long titles, complete tabs and original reply actions',{skip:!enabled||baseline,timeout:180_000},async()=>{
 const overrides=new Map([[join(process.cwd(),'components/NotificationProvider.tsx'),provider],[join(process.cwd(),'tests/fixtures/next-navigation-stub.ts'),navigation]])
 const [compiled,bundle]=await Promise.all([productionCss(),buildFixtureBundle(entry,overrides)])
 const baselineSha=process.env.NOTIFICATION_CENTERED_BASELINE_SHA
 const styles=[{version:'after',css:compiled+'\n'+bundle.css,js:bundle.js}]
 if(baselineSha){
  assert.match(baselineSha,/^[a-f0-9]{40}$/)
  const begin=compiled.indexOf('/* Notification center V3 centered rows: begin */'),end=compiled.indexOf('/* Notification center V3 centered rows: end */')
  assert.ok(begin>=0&&end>begin,'compiled baseline markers')
  const source=execFileSync('git',['show',baselineSha+':app/notifications/NotificationsClient.tsx'],{encoding:'utf8'})
  const before=await buildFixtureBundle(entry,new Map([...overrides,[join(process.cwd(),'app/notifications/NotificationsClient.tsx'),source]]))
  styles.unshift({version:'before',css:compiled.slice(0,begin)+compiled.slice(end+'/* Notification center V3 centered rows: end */'.length)+'\n'+before.css,js:before.js})
 }
 await mkdir(out,{recursive:true})
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch()
  try{
   for(const width of [320,390,430,1280])for(const theme of ['day','midnight'])for(const style of styles){
    const key=style.version+'-centered-'+engine.name()+'-'+width+'-'+theme
    const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1,hasTouch:width<768})
    try{
     const {page,writes}=await fixture(context,style.css,style.js,theme,centeredRows)
     await page.getByText('未读通知 665 条',{exact:true}).first().waitFor()
     await page.locator('#notification-centered-like [data-avatar-frame-layer="fixture-frame"]').waitFor()
     await page.waitForFunction(async()=>{
       const frameSelector='#notification-centered-like [data-avatar-frame-layer="fixture-frame"] > img'
       const avatarSelector='#notification-centered-like .notification-avatar img[alt="听见月光就想起那年演唱会的陈小满"]'
       const frame=document.querySelector<HTMLImageElement>(frameSelector),avatar=document.querySelector<HTMLImageElement>(avatarSelector)
       const loaded=(image:HTMLImageElement|null,path:string,alt:string)=>Boolean(image&&image.isConnected&&image.complete&&image.naturalWidth===128&&image.naturalHeight===128&&image.alt===alt&&image.currentSrc&&new URL(image.currentSrc,document.baseURI).pathname===path)
       if(!frame||!avatar||!loaded(frame,'/qa-frame.svg','')||!loaded(avatar,'/qa-avatar.svg','听见月光就想起那年演唱会的陈小满'))return false
       const frameSrc=frame.currentSrc,avatarSrc=avatar.currentSrc
       try{await Promise.all([frame.decode(),avatar.decode()])}catch{return false}
       return document.querySelector(frameSelector)===frame&&document.querySelector(avatarSelector)===avatar&&frame.currentSrc===frameSrc&&avatar.currentSrc===avatarSrc&&loaded(frame,'/qa-frame.svg','')&&loaded(avatar,'/qa-avatar.svg','听见月光就想起那年演唱会的陈小满')
     },undefined,{timeout:10_000})
     await page.screenshot({path:join(out,key+'.png')})
     if(style.version==='before')continue
     const m=await measureCentered(page)
     await writeFile(join(out,key+'-metrics.json'),JSON.stringify(m,null,2))
     console.info('CENTERED',key,JSON.stringify({overflow:m.overflow,header:m.header.height,dock:m.dock.width,rows:m.rows.map(row=>({id:row.id,height:row.box.height,paddingTop:row.paddingTop,paddingBottom:row.paddingBottom,avatarCenterDelta:row.avatar.centerY-row.box.centerY,lines:row.lines}))}))
     assert.equal(m.overflow,false,key+' no overflow')
     for(const row of m.rows){
      if(width<768){
        const topGap=row.firstTextTop! - row.box.y,bottomGap=row.box.bottom-row.visibleBottom
        assert.ok(Math.abs(topGap-bottomGap)<=2,key+' balanced visible edges '+JSON.stringify({topGap,bottomGap,id:row.id}))
      }else assert.ok(Math.abs(row.paddingTop-row.paddingBottom)<=2,key+' centered vertical padding '+row.id+' '+JSON.stringify(row))
      assert.ok(Math.abs(row.avatar.centerY-row.box.centerY)<=1.5,key+' avatar center '+row.id)
      assert.ok(Math.abs(row.body.centerY-row.box.centerY-(width<768?4:0))<=1.5,key+' body optical balance '+row.id)
      assert.ok(row.right.x>=row.body.x&&row.right.right<=row.body.right+1,key+' actions within content')
      assert.ok(Math.abs(row.right.right-m.rows[0].right.right)<=1,key+' consistent right edge '+row.id)
      assert.ok(row.right.y>=row.message.bottom-1,key+' actions below title and summary')
      assert.ok(row.primaryButtons.every(button=>button.x>=row.right.x-1&&button.right<=row.right.right+1&&Math.abs(button.centerY-row.right.centerY)<=1),key+' like, reply, read and clear share one baseline')
      assert.ok(row.typeLabel.x>=row.title.x&&row.typeLabel.y<row.title.bottom&&row.typeLabel.height<=row.title.height,key+' type badge inline with title')
      assert.ok(row.typeLabel.height<=12.5,key+' compact type badge does not enlarge title line')
      assert.ok(row.firstTextCenter!==null&&Math.abs(row.typeLabel.centerY-row.firstTextCenter)<=1.5,key+' type badge optical center '+JSON.stringify({type:row.typeLabel.centerY,title:row.firstTextCenter}))
      const opticalCenter=row.right.centerY+(width<768?6.5:0)
      assert.ok(Math.abs(row.time.centerY-opticalCenter)<=1,key+' time and actions share one baseline')
      assert.ok(row.actionGlyphs.every(center=>Math.abs(center-opticalCenter)<=1.5),key+' action visible glyphs share optical centre '+JSON.stringify({center:opticalCenter,glyphs:row.actionGlyphs}))
      if(Math.abs(row.time.centerY-opticalCenter)<=1)assert.ok(row.timeGlyphs.every(center=>Math.abs(center-opticalCenter)<=1.5),key+' time visible glyph shares optical centre '+JSON.stringify({center:opticalCenter,glyphs:row.timeGlyphs}))
     }
     const long=m.rows.find(row=>row.id==='notification-centered-like')!
     if(width<768){
      assert.ok(long.lines.length<=2&&long.lines.length>=1,key+' title two lines')
      assert.ok(long.lines.length===1||long.lines[1]>=2,key+' no isolated ending character')
      assert.equal(m.dock.width,44,key+' dock compact')
      const tabs=page.locator('.notification-category-tabs')
      await tabs.evaluate(el=>{el.scrollLeft=el.scrollWidth})
      const bar=(await tabs.boundingBox())!,review=(await page.getByRole('button',{name:'审核 1',exact:true}).boundingBox())!
      assert.ok(review.x>=bar.x-1&&review.x+review.width<=bar.x+bar.width+1,key+' all categories reachable')
      const targets=await page.locator('.notification-header-action,.notification-icon-action').evaluateAll(els=>els.map(el=>({w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height})))
      assert.ok(targets.every(rect=>rect.w>=44&&rect.h>=44),key+' touch targets')
      const dot=(await page.locator('#notification-centered-like .notification-unread-dot').boundingBox())!
      assert.ok(dot.x>=long.title.x&&dot.x>=long.avatar.right,key+' unread dot cannot cover avatar')
     }
     const like=page.locator('#notification-centered-like')
     assert.equal(await like.locator('.notification-avatar > span.absolute').count(),0,key+' no decorative heart over frame')
     assert.equal(await like.getByText('点赞',{exact:true}).count(),1)
     assert.ok(await like.getByRole('link',{name:'查看点赞',exact:true}).count())
     assert.equal(await like.locator('.notification-avatar-shell').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)')
     assert.equal(await like.locator('.notification-avatar-shell').evaluate(el=>getComputedStyle(el).boxShadow),'none')
     assert.equal(await like.locator('.notification-avatar img[alt]').first().evaluate(el=>{const radius=getComputedStyle(el).borderTopLeftRadius;return radius.endsWith('%')?parseFloat(radius)>=50:parseFloat(radius)>=el.getBoundingClientRect().width/2}),true)
     const review=page.locator('#notification-aggregate')
     assert.equal(await review.getByRole('button',{name:'清除这条通知'}).count(),0)
     assert.equal(await review.getByText('当前有 27 条帖子待审核').count(),1)
     const reply=page.locator('#notification-centered-reply')
     assert.equal(await reply.getByRole('button',{name:'点赞',exact:true}).evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)',key+' no opaque like-button background')
     const unliked=reply.getByRole('button',{name:'点赞',exact:true})
     assert.equal(await unliked.textContent(),'',key+' like count not shown')
     if(width<768){const touch=(await unliked.boundingBox())!;assert.ok(touch.height>=44&&touch.width>=(width<=360?40:44),key+' enlarged like touch target')}
     assert.ok((await unliked.locator('svg').boundingBox())!.width>=18,key+' larger icon')
     assert.equal(await unliked.locator('svg').getAttribute('fill'),'none',key+' outlined unliked heart')
     await unliked.click()
     await reply.getByRole('button',{name:'取消点赞',exact:true}).waitFor()
     assert.equal(await reply.getByRole('button',{name:'取消点赞',exact:true}).locator('svg').getAttribute('fill'),'currentColor',key+' filled liked heart')
     assert.equal(await reply.getByRole('button',{name:'取消点赞',exact:true}).textContent(),'',key+' liked count not shown')
     await reply.getByRole('button',{name:'取消点赞',exact:true}).click()
     await reply.getByRole('button',{name:'点赞',exact:true}).waitFor()
     assert.equal(await reply.getByRole('button',{name:'点赞',exact:true}).locator('svg').getAttribute('fill'),'none',key+' unlike restores outline')
     assert.deepEqual(writes,['like:centered-reply','unlike:centered-reply'])
     const oldArticle=await reply.locator('article').boundingBox()
     await reply.getByRole('button',{name:'直接回复'}).click()
     await reply.locator('textarea').fill('合成回复编辑内容')
     assert.equal(await reply.locator('article.is-unread').count(),1)
     assert.deepEqual(writes,['like:centered-reply','unlike:centered-reply'])
     assert.ok(Math.abs((await reply.locator('article').boundingBox())!.height-oldArticle!.height)<=1)
     await reply.getByRole('button',{name:'直接回复'}).click()
     await reply.locator('textarea').waitFor({state:'detached'})
     const actualReviewResponse=page.waitForResponse(response=>{
       const url=new URL(response.url())
       return url.pathname==='/api/notifications'&&url.searchParams.get('category')==='review'&&url.searchParams.get('page')==='1'&&!url.searchParams.has('order')&&response.request().method()==='GET'&&response.ok()
     })
     await page.getByRole('button',{name:'审核 1',exact:true}).click()
     const actualReviewPayload=await (await actualReviewResponse).json()
     assert.equal(actualReviewPayload.total,1)
     assert.deepEqual(actualReviewPayload.notifications.map((item:{id:string})=>item.id),['aggregate'])
     const committed=await page.waitForFunction(()=>{
       const rows=document.querySelectorAll('.notification-feed-list .notification-list-item')
       const selected=document.querySelector('.notification-category-tabs button[aria-current="true"]')
       if(new URLSearchParams(location.search).get('category')!=='review'||selected?.textContent?.trim()!=='审核 1'||document.querySelector('.notification-feed-list > [role="status"]')||rows.length!==1||rows[0].parentElement?.id!=='notification-aggregate')return false
       const row=rows[0],summary=row.querySelector('.notification-summary')?.textContent?.trim()
       if(summary!=='当前有 27 条帖子待审核')return false
       return {summary,rows:rows.length,clear:row.querySelectorAll('button[aria-label="清除这条通知"]').length,reviewLink:row.querySelector('a[href="/admin/review?type=post"]')?.getAttribute('href'),categoryRead:Array.from(document.querySelectorAll('.notification-header-actions button')).filter(button=>button.textContent?.trim()==='此分类已读').length}
     })
     assert.deepEqual(await committed.jsonValue(),{summary:'当前有 27 条帖子待审核',rows:1,clear:0,reviewLink:'/admin/review?type=post',categoryRead:1})
    }finally{await context.close()}
   }
  }finally{await browser.close()}
 }
})
