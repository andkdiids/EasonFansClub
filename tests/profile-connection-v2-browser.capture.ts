import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const rows = Array.from({length:30},(_,i)=>({id:'friend-'+i,uid:80000+i,name:'被关注院友 '+i,avatarUrl:null,relation:'FOLLOWING'}))
const fans = Array.from({length:30},(_,i)=>({id:'fan-'+i,uid:81000+i,name:'粉丝院友 '+i,avatarUrl:null,relation:'FOLLOW_BACK'}))
const matched = {...rows[0],id:'rare',uid:42,name:'未加载 RareNeedle'}
const dir='artifacts/profile-connections-v2'
async function main(){
  const e = await buildFixtureBundle("import React from 'react'; import {createRoot} from 'react-dom/client'; import RelationshipList from './app/user/[uid]/connections/RelationshipList'; const root=createRoot(document.querySelector('#root')); const render=()=>{const q=new URLSearchParams(location.search);root.render(location.pathname.startsWith('/user/8')?<h1>其他用户主页</h1>:<RelationshipList ownerId='owner' ownerUid={727} ownerName='小鹿' viewerId='owner' kind={q.get('tab')==='followers'?'followers':'following'} initialQuery={q.get('q')||''} initialCounts={{following:425,followers:30}} initialList={{page:1,totalPages:15,users:"+JSON.stringify(rows)+"}} />)}; window.addEventListener('popstate',render); document.addEventListener('click',event=>{const a=event.target.closest('a[href^=\\\"/user/8\\\"]');if(a){event.preventDefault();history.pushState({},'',a.href);queueMicrotask(render)}}); render();")
  const css = await productionCss()
  await mkdir(dir,{recursive:true})
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const width of (engine===chromium?[320,390,1280]:[390])){
        const context=await browser.newContext({viewport:{width,height:820},isMobile:width<500,hasTouch:width<500,...(engine===chromium&&width===390?{recordVideo:{dir,size:{width,height:820}}}:{})})
        try{
          await serveShell(context,css+e.css)
          let followRequests=0, fanLoads=0
          await context.route('**/api/users/owner/connections?*',async route=>{
            const query=new URL(route.request().url()).searchParams
            const q=query.get('q')
            if(q==='old'){await new Promise(resolve=>setTimeout(resolve,500))}
            if(query.get('tab')==='followers'&&!q)fanLoads++
            const selected = q==='RareNeedle'||q==='00042' ? [matched] : q ? [] : query.get('tab')==='followers'?fans:rows
            const page=Number(query.get('page'))
            const users=page===1?selected:selected.map((row,i)=>({...row,id:row.id+'-p'+page,name:'第 '+page+' 页 · '+i}))
            await route.fulfill({json:{page,totalPages:q?1:query.get('tab')==='followers'?1:15,users,counts:{following:425+followRequests,followers:30}}}).catch(()=>{})
          })
          await context.route('**/api/friends/connection-counts',route=>route.fulfill({json:{viewerId:'owner',following:425+followRequests,followers:30}}))
          await context.route('**/api/friends/fan-0/follow',async route=>{
            assert.equal(route.request().method(),'POST');followRequests++
            await route.fulfill({json:{ok:true,followed:true,relation:'MUTUAL',followDelta:1}})
          })
          const page=await context.newPage()
          const mount=async()=>{await page.addScriptTag({content:'window.__name=fn=>fn'});await page.addScriptTag({content:e.js})}
          await page.goto('http://post-qa.test/');await mount()
          await page.getByRole('heading',{name:'小鹿'}).waitFor()
          const list=page.getByRole('tabpanel',{name:/关注/})
          await list.getByText('被关注院友 0',{exact:true}).waitFor()
          const search=page.getByRole('searchbox',{name:'搜索昵称或 UID'})
          await search.fill('old');await page.waitForTimeout(280);await search.fill('RareNeedle')
          await page.getByText('未加载 RareNeedle',{exact:true}).waitFor()
          await page.waitForTimeout(360)
          assert.equal(await page.getByText('未加载 RareNeedle',{exact:true}).count(),1)
          await search.fill('00042')
          await page.getByText('UID 00042',{exact:true}).waitFor()
          if(width===390)await page.screenshot({path:dir+'/search-'+engine.name()+'.png'})
          await page.getByRole('button',{name:'清空搜索'}).click()
          await list.getByText('被关注院友 4',{exact:true}).waitFor()
          if(engine===chromium&&width===390){
            await page.waitForTimeout(550)
            const box=(await list.boundingBox())!
            const y=Math.round(box.y+Math.min(150,box.height/2))
            const session=await context.newCDPSession(page)
            const touch=(type:'touchStart'|'touchMove'|'touchEnd',x?:number)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:x===undefined?[]:[{x,y}]})
            await touch('touchStart',245);await touch('touchMove',203);await page.waitForTimeout(45);await touch('touchMove',158);await page.waitForTimeout(35)
            const dragged=await page.locator('[data-relationship-list]').evaluate(node=>({ drag:(node as HTMLElement).style.getPropertyValue('--drag'),follow:node.getAttribute('data-dragging'),line:(node as HTMLElement).style.getPropertyValue('--indicator') }))
            assert.equal(dragged.follow,'true')
            assert.ok(parseFloat(dragged.drag)<-30, JSON.stringify(dragged))
            assert.ok(parseFloat(dragged.line)>0&&parseFloat(dragged.line)<100)
            await page.waitForTimeout(80);await touch('touchMove',58);await touch('touchEnd')
          }else await page.getByRole('tab',{name:/粉丝/}).click()
          await page.getByRole('tab',{name:/粉丝/}).and(page.locator('[aria-selected=true]')).waitFor()
          await page.getByRole('button',{name:'回关：粉丝院友 0'}).click()
          await page.getByRole('button',{name:'已互关：粉丝院友 0'}).waitFor()
          assert.equal(followRequests,1)
          await page.getByRole('tab',{name:/关注/}).click()
          await list.waitFor()
          await page.waitForTimeout(260)
          const initialScroll=await list.evaluate(el=>{el.scrollTop=186;el.dispatchEvent(new Event('scroll'));return {y:el.scrollTop,height:el.clientHeight,full:el.scrollHeight,deck:el.parentElement?.parentElement?.getBoundingClientRect().height}})
          assert.equal(initialScroll.y,186,JSON.stringify(initialScroll))
          await page.evaluate(()=>window.addEventListener('relationship-list-save',()=>{const el=document.querySelector('[role=tabpanel][aria-hidden=false]'); sessionStorage.setItem('fixture-return-y',String(el?.scrollTop??-1))},{once:true}))
          await list.getByRole('link',{name:/被关注院友 6/}).click()
          await page.getByRole('heading',{name:'其他用户主页'}).waitFor()
          await page.evaluate(()=>history.back())
          await page.getByRole('heading',{name:'小鹿'}).waitFor()
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
          await page.waitForTimeout(140)
          const restored=await list.evaluate(el=>el.scrollTop)
          const beforeNavigation=await page.evaluate(()=>Number(sessionStorage.getItem('fixture-return-y')))
          assert.ok(beforeNavigation >= 150 && Math.abs(restored-beforeNavigation)<4, 'scroll position was '+restored+'; wanted '+beforeNavigation)
          assert.ok(fanLoads<=2)
          if(engine===chromium)await page.screenshot({path:dir+'/list-'+width+'.png'})
          console.log(engine.name(),width,'search, switch, inline follow, return')
        }finally{await context.close()}
      }
    }finally{await browser.close()}
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1})
