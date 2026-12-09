import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { chromium,webkit } from 'playwright'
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
test('real dock: warm four surfaces, chat back, realtime/slow-error, separate mounted owners', {skip:process.env.ACTIVITY_DOCK_WARM_QA!=='1',timeout:150_000},async()=>{
  const bundle=await buildFixtureBundle(entry)
  const css=await productionCss()
  const evidence=process.env.ECFC_QA_EVIDENCE
  for(const [engine,width] of [[chromium,1280],[webkit,390]] as const){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width,height:820},...(evidence?{recordVideo:{dir:evidence}}:{})})
      await serveShell(context,css)
      const page=await context.newPage()
      page.setDefaultTimeout(10_000)
      const errors:string[]=[]
      page.on('pageerror',(error)=>errors.push(error.message))
      const counters={ growth:0, refresh:0, contacts:0, searches:0, conversations:0, messages:0 }
      let freeze=false, incoming=false,failColdGrowth=false,startDelay=90
      await page.goto('http://post-qa.test/')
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
          return {data:{messages:[],relation:{relation:'MUTUAL',isBlocked:false,canSendNormalMessage:true},beforeCursor:'',cursor:'',hasOlder:false}}
        }
        if(path==='/api/friends/list'){
          if(next.searchParams.has('q')){counters.searches++;await delay(130);return {data:{results:[result(owner,5),result(owner,12)]}}}
          counters.contacts++
          return {data:{friends:Array.from({length:45},(_,i)=>result(owner,i)),friendTotal:45,groups:[],ungroupedCount:45}}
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
      const scrollGrowth=await today.evaluate((element)=>{element.scrollTop=220;return element.scrollTop})
      assert.ok(scrollGrowth>0)
      await tab('新生活').click()
      const life=page.locator('.growth-new-life-panel')
      await life.waitFor()
      assert.equal(counters.growth,1)
      await life.evaluate((element)=>{element.scrollTop=160})
      await tab('今天只做一件事').click()
      assert.ok(Math.abs(await today.evaluate(el=>el.scrollTop)-scrollGrowth)<3)
      assert.equal(counters.refresh,0)
      assert.equal(counters.conversations,0)
      assert.equal(counters.contacts,0)
      await tab('好友').click()
      const chats=page.locator('.friend-chat-list')
      await chats.getByText('私信摘要 user-a 13',{exact:true}).waitFor()
      const baselineRequests=counters.conversations
      const desired=await chats.evaluate(el=>{el.scrollTop=580;return el.scrollTop})
      assert.ok(desired>0)
      const chat=page.getByRole('button',{name:'打开与user-a 13的聊天',exact:true})
      await chat.click()
      await page.getByRole('textbox',{name:'私信内容'}).waitFor()
      const back=page.getByRole('button',{name:'返回好友列表'})
      await back.click()
      const warmAt=Date.now()
      await chats.getByText('私信摘要 user-a 13',{exact:true}).waitFor()
      assert.ok(Date.now()-warmAt<600)
      assert.ok(Math.abs(await chats.evaluate(el=>el.scrollTop)-desired)<3)
      assert.equal(counters.conversations,baselineRequests)
      await tab('通讯录').click()
      const search=page.getByRole('textbox',{name:'搜索好友或其他用户'})
      await page.locator('[data-friend-id="user-a-friend-32"]').waitFor()
      const contactsCold=counters.contacts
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
      if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-warm-conversation.png')})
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
