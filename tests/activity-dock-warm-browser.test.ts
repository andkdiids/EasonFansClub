import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { chromium,webkit,type Locator,type Page } from 'playwright'
import { buildFixtureBundle,productionCss,serveShell } from './fixtures/post-detail-harness'

const entry=`
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FriendDock } from './components/FriendDock'
function Fixture(){
  const [owner,setOwner]=useState('user-a')
  window.__owner=owner;window.__switch=(value)=>setOwner(value)
  return <FriendDock currentUserId={owner}/>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
`

const result=(owner:string,index:number)=>({
  id:owner+'-friend-'+index,uid:10000+index,nickname:owner+' '+index,displayName:owner+' '+index,
  relationshipStatus:'FRIEND',level:1,friendRemark:null,isOnline:false,conversationId:owner+'-'+index,createdAt:'2026-12-01T00:00:00Z',
})
const date='2026-12-09T02:00:00Z'
const overview=(owner:string)=>({
  points:owner==='user-a'?241:998,todayEarned:7,today:{dateKey:'2026-12-09',total:24,completed:1,coreTotal:24,coreCompleted:1,bonusTotal:0,bonusCompleted:0,listTotal:24,listCompleted:1,complete:false,items:Array.from({length:24},(_,i)=>({code:'task-'+i,title:'任务 '+i,description:'...',reward:2,progress:1,cap:2}))},
  passive:{items:[]},week:{completedDays:2,totalDays:7,milestones:[]},newLife:{total:20,completedCount:1,items:Array.from({length:20},(_,i)=>({code:'life-'+i,title:'新生活目标 '+i,description:'...',reward:7,progress:1,cap:2}))},rewardRules:[],
})
const delay=(ms:number)=>new Promise<void>((done)=>setTimeout(done,ms))
const scrollValue=(pane:Locator)=>pane.evaluate(el=>el.scrollTop)

async function checkHiddenRail(pane: Locator) {
  const style = await pane.evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error('Expected an HTML scroll region')
    const css = getComputedStyle(el)
    const rail = getComputedStyle(el, '::-webkit-scrollbar')
    const gap = el.offsetWidth - el.clientWidth - parseFloat(css.borderInlineStartWidth) - parseFloat(css.borderInlineEndWidth)
    return { overflows: el.scrollHeight > el.clientHeight, xOverflows: el.scrollWidth > el.clientWidth, scrollY: css.overflowY,
      width: css.getPropertyValue('scrollbar-width'), hidden: rail.display === 'none' || rail.width === '0px', gap }
  })
  assert.ok(style.overflows)
  assert.equal(style.xOverflows, false)
  assert.equal(style.scrollY, 'auto')
  assert.ok(style.width === 'none' || style.hidden)
  assert.ok(style.gap <= 1, JSON.stringify(style))
}

async function settleNativeScroll(pane: Locator) {
  // Native wheel and touch momentum may continue after the first nonzero
  // scrollTop. A new test position must not be captured during that motion.
  await pane.evaluate(el => new Promise<void>((resolve, reject) => {
    const started = performance.now()
    let lastMotion = started
    let previous = el.scrollTop
    const frames = [(now: number) => {
      const current = el.scrollTop
      if (Math.abs(current - previous) > 0.1) lastMotion = now
      previous = current
      if (now - lastMotion >= 160) { resolve(); return }
      if (now - started >= 2_500) { reject(new Error('Native scroll did not settle')); return }
      requestAnimationFrame(frames[0])
    }]
    requestAnimationFrame(frames[0])
  }))
}

async function checkNativeScrolling(page: Page, pane: Locator, touch: boolean) {
  await checkHiddenRail(pane)
  await pane.evaluate(el=>{el.scrollTop=0})
  if (touch) {
    // A tab click selects its pane before the track finishes moving. Wait for
    // its real transition, then focus without scrolling the clipped pager.
    const target = await pane.elementHandle()
    try {
      await page.waitForFunction(el => {
        const track = el?.closest('.friend-swipe-track')
        return !track || track.getAnimations().every(animation =>
          !animation.pending && animation.playState !== 'running')
      }, target, { polling: 'raf', timeout: 2_500 })
    } finally {
      await target?.dispose()
    }
    await pane.evaluate(el => {
      if (!(el instanceof HTMLElement)) throw new Error('Expected an HTML scroll region')
      el.focus({ preventScroll: true })
    })
  } else {
    await pane.focus()
  }
  // Commit focus and the new panel's scroll box before sending one native key.
  // WebKit can receive the key before the scrollable region is on a rendered frame.
  await pane.evaluate(async el => {
    for (let i = 0; i < 2; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (document.activeElement !== el) throw new Error('Scroll region lost focus before PageDown')
    if (el.clientHeight === 0 || el.scrollHeight <= el.clientHeight) throw new Error('Scroll region was not laid out before PageDown')
  })
  await page.keyboard.press('PageDown')
  const viewport = await pane.elementHandle()
  try {
    await page.waitForFunction(el => el instanceof HTMLElement && el.scrollTop >= 10, viewport,
      { polling: 'raf', timeout: 3_000 })
  } finally {
    await viewport?.dispose()
  }
  assert.ok((await scrollValue(pane))>=10,'native keyboard scroll')
  // PageDown must settle before independently testing pointer input.
  await settleNativeScroll(pane)
  await pane.evaluate(el=>{el.scrollTop=0})
  const mode = touch ? 'emulated touch scroll' : 'native wheel scroll'
  if(touch) {
    // Real taps/scrolls are dispatched in viewport coordinates. An animating
    // neighboring pane can have a nonempty box while a different surface is
    // hit at that point. Require a stable, hittable path inside this scroller.
    const path = await pane.evaluate(el => new Promise<{ x:number; start:number; end:number }>((resolve, reject) => {
      const deadline = performance.now() + 2_500
      let previous = ""
      let stableFrames = 0
      // Object methods remain self-contained when Playwright serializes the page function.
      const gesture = {
        ownsPoint(x: number, y: number) {
          let target = document.elementFromPoint(x, y)
          if (!target || !el.contains(target)) return false
          for (; target && target !== el; target = target.parentElement) {
            const css = getComputedStyle(target)
            if (css.touchAction === "none" || (/(auto|scroll)/.test(css.overflowY) && target.scrollHeight > target.clientHeight)) return false
          }
          return target === el
        },
        findFrame() {
          const rect = el.getBoundingClientRect()
          const left = Math.max(0, rect.left)
          const right = Math.min(window.innerWidth, rect.right)
          const top = Math.max(0, rect.top)
          const bottom = Math.min(window.innerHeight, rect.bottom)
          let found: { x:number; start:number; end:number } | null = null
          for (const vertical of [0.75, 0.65, 0.85]) {
            const start = Math.floor(top + (bottom - top) * vertical)
            const end = start - 120
            if (end < top + 8 || start >= bottom - 8) continue
            for (const horizontal of [0.55, 0.35, 0.75]) {
              const x = Math.floor(left + (right - left) * horizontal)
              if (gesture.ownsPoint(x, start) && gesture.ownsPoint(x, start - 60) && gesture.ownsPoint(x, end)) {
                found = { x, start, end }; break
              }
            }
            if (found) break
          }
          const signature = found ? JSON.stringify({ found, left, right, top, bottom }) : ""
          stableFrames = signature && signature === previous ? stableFrames + 1 : 0
          previous = signature
          if (found && stableFrames >= 3) return resolve(found)
          if (performance.now() >= deadline) return reject(new Error("No stable native touch path in " + el.className))
          requestAnimationFrame(gesture.findFrame)
        }
      }
      requestAnimationFrame(gesture.findFrame)
    }))
    const cdp = await page.context().newCDPSession(page)
    try {
      for (let i = 0; i <= 8; i++) {
        const y = Math.round(path.start + (path.end - path.start) * i / 8)
        await cdp.send('Input.dispatchTouchEvent', { type:i===0?'touchStart':'touchMove', touchPoints:[{id:1,x:path.x,y}] })
        await delay(20)
      }
      await cdp.send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] })
    } finally {
      await cdp.detach()
    }
  } else {
    await pane.hover()
    await page.mouse.wheel(0,210)
  }
  const scrollTarget = await pane.elementHandle()
  try {
    await page.waitForFunction(el => el instanceof HTMLElement && el.scrollTop >= 10, scrollTarget,
      { polling:'raf', timeout:3_000 })
  } finally {
    await scrollTarget?.dispose()
  }
  assert.ok((await scrollValue(pane))>=10,mode)
  await settleNativeScroll(pane)
}

test('real dock: warm four surfaces, chat back, realtime/slow-error, separate mounted owners', {skip:process.env.ACTIVITY_DOCK_WARM_QA!=='1',timeout:150_000},async()=>{
  const bundle=await buildFixtureBundle(entry)
  const css=await productionCss()
  const evidence=process.env.ECFC_QA_EVIDENCE
  for(const [engine,width,touch,theme] of [[chromium,1280,false,'day'],[webkit,390,false,'midnight'],[chromium,390,true,'day']] as const){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width,height:820},hasTouch:touch,isMobile:touch,...(evidence?{recordVideo:{dir:evidence}}:{})})
      await serveShell(context,css)
      const page=await context.newPage()
      page.setDefaultTimeout(10_000)
      const errors:string[]=[]
      page.on('pageerror',(error)=>errors.push(error.message))
      const counters={ growth:0, refresh:0, contacts:0, searches:0, conversations:0, messages:0 }
      let freeze=false, incoming=false,failColdGrowth=false,startDelay=90,chatOlder=0,groupOlder=0
      let requestedOpenRead = false
      let releaseOpenRead: () => void = () => undefined
      const heldOpenRead = new Promise<void>(resolve => { releaseOpenRead = resolve })
      await page.goto('http://post-qa.test/')
      await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),theme)
      await page.exposeFunction('__api',async(url:string,method:string,owner:string)=>{
        const next=new URL(url,'http://post-qa.test/')
        const path=next.pathname
        if(path==='/api/growth/refresh'){counters.refresh++;return {status:500,data:{message:'unexpected passive reconcile'}}}
        if(path==='/api/growth'){counters.growth++;await delay(startDelay);return failColdGrowth?{status:503,data:{message:'成长接口暂不可用'}}:{data:overview(owner)}}
        if(path==='/api/direct-conversations'&&method==='GET'){
          counters.conversations++
          if(freeze)await delay(1100)
          if(freeze&&!incoming)return {status:503,data:{message:'夹具模拟弱网'}}
          return {data:{friendTotal:40,conversations:Array.from({length:40},(_,i)=>({
            id:owner+'-'+i,otherUser:result(owner,i),lastMessageAt:new Date(Date.parse(date)-i*1000).toISOString(),
            pinnedAt:null,unreadCount:incoming&&i===0?1:0,latestMessage:{id:'latest-'+i,content:incoming&&i===0?'新到私信':'私信摘要 '+owner+' '+i,createdAt:date,senderId:owner+'-friend-'+i},
          }))}}
        }
        if(path.startsWith('/api/direct-conversations/')&&path.endsWith('/messages')){
          counters.messages++
          const older=next.searchParams.has('before')
          if(older) chatOlder++
          return {data:{messages:Array.from({length:older?12:28},(_,i)=>({
            id:(older?'old-':'visible-')+i,clientMessageId:null,readAt:null,type:'TEXT',senderId:owner+'-friend-13',
            content:(older?'早期聊天 ':'当前聊天 ')+i,createdAt:new Date(Date.parse(date)+(older?i-50:i)*120000).toISOString(),
          })),relation:{relation:'MUTUAL',isBlocked:false,canSendNormalMessage:true},beforeCursor:older?'older':'fixture-before',cursor:'fixture-end',hasOlder:!older}}

        }
        if(path==='/api/direct-conversations/user-a-13/read'&&method==='POST'&&!requestedOpenRead){
          requestedOpenRead = true
          await heldOpenRead
          return {data:{unreadCount:0}}
        }
        if(path==='/api/friends/list'){
          if(next.searchParams.has('q')){counters.searches++;await delay(130);return {data:{results:[result(owner,5),result(owner,12)]}}}
          counters.contacts++
          const group=next.searchParams.get('groupId')
          const second=next.searchParams.get('page')==='2'
          if(group&&second) groupOlder++
          return {data:{friends:Array.from({length:group?20:45},(_,i)=>result(owner,group&&second?100+i:i)),
            friendTotal:45,groups:[{id:'fixture-group',name:'夹具好友组',sortOrder:0,count:40}],ungroupedCount:0,hasMore:Boolean(group&&!second)}}

        }
        return {data:{}}
      })
      await page.addScriptTag({content:"window.fetch=async(input,init)=>{const result=await window.__api(typeof input==='string'?input:input.url,init?.method??'GET',window.__owner);return new Response(JSON.stringify(result.data),{status:result.status??200,headers:{'content-type':'application/json'}})}"})
      await page.addScriptTag({content:bundle.js})
      const tab=(name:string)=>page.getByRole('tab',{name,exact:true})
      await page.getByRole('button',{name:'打开活跃症窗口'}).click()
      const today=page.locator('.growth-today-panel')
      await today.waitFor()
      assert.equal(await tab('今天只做一件事').getAttribute('aria-selected'),'true')
      await checkNativeScrolling(page,today,touch)
      await today.evaluate((element)=>{element.scrollTop=220})
      await settleNativeScroll(today)
      const scrollGrowth=await scrollValue(today)
      assert.ok(scrollGrowth>0)
      await tab('新生活').click()
      const life=page.locator('.growth-new-life-panel')
      await life.waitFor()
      await checkNativeScrolling(page,life,touch)
      assert.equal(counters.growth,1)
      await life.evaluate((element)=>{element.scrollTop=160})
      await tab('今天只做一件事').click()
      await today.waitFor({state:'visible'})
      await settleNativeScroll(today)
      assert.ok(Math.abs(await today.evaluate(el=>el.scrollTop)-scrollGrowth)<3)
      assert.equal(counters.refresh,0)
      assert.equal(counters.conversations,0)
      // Current main prewarms the Contacts neighbor once after Today settles.
      // The two phase timers can fire during real touch/scroll settling.
      assert.ok(counters.contacts <= 1, 'only one idle Contacts prewarm is allowed')
      await tab('好友').click()
      const chats=page.locator('.friend-chat-list')
      await chats.getByText('私信摘要 user-a 13',{exact:true}).waitFor()
      await checkNativeScrolling(page,chats,touch)
      const baselineRequests=counters.conversations
      const desired=await chats.evaluate(el=>{el.scrollTop=580;return el.scrollTop})
      assert.ok(desired>0)
      const chat=page.getByRole('button',{name:'打开与user-a 13的聊天',exact:true})
      await chat.click()
      const composer=page.getByRole('textbox',{name:'私信内容'})
      await composer.waitFor()
      const chatLog=page.getByRole('region',{name:'私信聊天记录'})
      try {
        const latest = chatLog.locator('[data-direct-message-id="visible-27"]')
        await latest.getByText('当前聊天 27',{exact:true}).waitFor()
        await latest.evaluate(async () => {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        })
        assert.equal(requestedOpenRead,true,'open chat must send the read ACK while at the bottom')
        const bottomGap=await chatLog.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)
        assert.ok(bottomGap<5,'chat opens at the last message while the read ACK remains pending')
      } finally {
        releaseOpenRead()
      }
      await checkNativeScrolling(page,chatLog,touch)
      const historyButton=chatLog.getByRole('button',{name:'加载更早消息'})
      await historyButton.scrollIntoViewIfNeeded()
      const beforeAnchor=await chatLog.evaluate(el=>{
        const viewportTop=el.getBoundingClientRect().top
        const row=Array.from(el.querySelectorAll<HTMLElement>('[data-direct-message-id]')).find(item=>item.getBoundingClientRect().bottom>viewportTop)
        return row ? {id:row.dataset.directMessageId,offset:row.getBoundingClientRect().top-viewportTop} : null
      })
      assert.ok(beforeAnchor?.id)
      await historyButton.click()
      await chatLog.getByText('早期聊天 0',{exact:true}).waitFor({state:'attached'})
      assert.equal(chatOlder,1)
      const afterOffset=await chatLog.evaluate((el,id)=>{
        const row=Array.from(el.querySelectorAll<HTMLElement>('[data-direct-message-id]')).find(item=>item.dataset.directMessageId===id)
        return row ? row.getBoundingClientRect().top-el.getBoundingClientRect().top : null
      },beforeAnchor.id)
      assert.ok(afterOffset!==null&&Math.abs(afterOffset-beforeAnchor.offset)<=3,'older history preserves the same visible row and offset')
      assert.ok(await composer.isVisible(),'composer stays usable while history scrolls')
      const back=page.getByRole('button',{name:'返回好友列表'})
      await back.click()
      const warmAt=Date.now()
      await chats.getByText('私信摘要 user-a 13',{exact:true}).waitFor()
      assert.ok(Date.now()-warmAt<600)
      assert.ok(Math.abs(await chats.evaluate(el=>el.scrollTop)-desired)<3)
      assert.ok(counters.conversations>=baselineRequests&&counters.conversations<=baselineRequests+1,'reading actual chat history can invalidate the list once; cached position still restores')
      await tab('通讯录').click()
      const search=page.getByRole('textbox',{name:'搜索好友或其他用户'})
      await page.locator('[data-friend-id="user-a-friend-32"]').waitFor()
      const contacts=page.getByRole('region',{name:'通讯录好友列表'})
      await checkNativeScrolling(page,contacts,touch)
      assert.equal(await contacts.evaluate(el=>getComputedStyle(el).paddingRight),'32px','A-Z keeps its working inset')
      const contactsCold=counters.contacts
      assert.equal(contactsCold,1,'explicit Contacts opening reuses idle prewarm or fetches once')
      const queriesBeforeShortInput=counters.searches
      await search.fill('测')
      await page.getByText('请输入至少 2 个字符',{exact:true}).waitFor()
      // The hint can render before debounce. Wait beyond the configured 600ms
      // so this catches a short-term request, not just its async scheduling.
      await delay(720)
      assert.equal(counters.searches,queriesBeforeShortInput)
      assert.equal(counters.contacts,contactsCold)
      await search.fill('测试')
      await page.locator('[data-friend-id="user-a-friend-5"]').waitFor()
      assert.equal(counters.searches,1)
      await tab('新生活').click()
      await tab('通讯录').click()
      assert.equal(await search.inputValue(),'测试')
      await page.locator('[data-friend-id="user-a-friend-5"]').waitFor()
      assert.equal(counters.searches,1)
      assert.equal(counters.contacts,contactsCold)
      await tab('好友').click()
      freeze=true
      await page.evaluate(()=>window.dispatchEvent(new CustomEvent('realtime:event',{detail:{type:'notification-changed',changed:['message']}})))
      assert.ok(await chats.getByText('私信摘要 user-a 13',{exact:true}).count())
      await delay(1250)
      assert.ok(await chats.getByText('私信摘要 user-a 13',{exact:true}).count())
      assert.equal(await page.getByText('夹具模拟弱网').count(),0)
      incoming=true
      await page.evaluate(()=>window.dispatchEvent(new CustomEvent('realtime:event',{detail:{changed:['message']}})))
      await chats.getByText('新到私信',{exact:true}).waitFor()
      assert.equal(counters.contacts,contactsCold)
      await tab('通讯录').click()
      await search.fill('')
      await page.getByRole('button',{name:'分组',exact:true}).click()
      const grouped=page.getByRole('region',{name:'好友分组列表'})
      const toggle=grouped.getByRole('button',{name:'夹具好友组 (40)',exact:true})
      await toggle.waitFor()
      if(await toggle.getAttribute('aria-expanded')==='false') await toggle.click()
      await grouped.locator('[data-friend-id="user-a-friend-12"]').waitFor()
      await checkNativeScrolling(page,grouped,touch)
      assert.equal(await grouped.evaluate(el=>getComputedStyle(el).paddingRight),'12px','group mode has no empty A-Z gutter')
      await grouped.getByRole('button',{name:'加载更多夹具好友组好友',exact:true}).click()
      await grouped.locator('[data-friend-id="user-a-friend-119"]').waitFor()
      assert.equal(groupOlder,1)
      await tab('好友').click()
      if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-'+width+'-warm-conversation.png')})
      await page.evaluate(()=>(window as unknown as {__switch:(id:string)=>void}).__switch('user-b'))
      await page.getByRole('button',{name:'打开活跃症窗口'}).waitFor()
      assert.equal(await page.getByText('新到私信',{exact:true}).count(),0)
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('friends:list:return-state')),null)
      failColdGrowth=true;startDelay=300
      await page.getByRole('button',{name:'打开活跃症窗口'}).click()
      await page.getByRole('alert').filter({hasText:'成长接口暂不可用'}).waitFor()
      assert.equal(await page.getByText('241',{exact:true}).count(),0)
      failColdGrowth=false
      await page.getByRole('button',{name:'重试',exact:true}).click()
      await today.getByText('998',{exact:true}).waitFor()
      await tab('好友').click()
      freeze=false
      await chats.getByText('私信摘要 user-b 5',{exact:true}).waitFor()
      assert.equal(await chats.getByText('私信摘要 user-a 5',{exact:true}).count(),0)
      await page.evaluate(()=>{
        const channel=new BroadcastChannel('eason-private-sync:user-b')
        channel.postMessage({userId:'user-b',type:'logout'});channel.close()
      })
      await page.locator('.friend-dock').waitFor({state:'detached'})
      assert.deepEqual(errors,[])
      await context.close()
    }finally{await browser.close()}
  }
})
