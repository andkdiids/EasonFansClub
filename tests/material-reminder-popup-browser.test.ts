import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium,webkit} from 'playwright'
import {buildFixtureBundle,serveShell} from './fixtures/post-detail-harness'

const fixture=`
import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {MaterialReminderPopup} from './components/MaterialReminderPopup'
import {usePopupBlocker} from './components/PopupPriority'
function Root(){
  const [block,setBlock]=useState(true)
  usePopupBlocker(block)
  return <><button onClick={()=>setBlock(false)}>释放操作</button>{block?<div role="dialog" aria-modal="true">正在操作</div>:null}<MaterialReminderPopup/></>
}
createRoot(document.getElementById('root')).render(<Root/>)
`

test('actual reminder controller defers busy operations, displays only visible slide, updates sold-out, and closes once', {skip:process.env.MATERIAL_REMINDER_BROWSER_QA!=='1',timeout:100000},async()=>{
  const {js,css}=await buildFixtureBundle(fixture)
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const width of [320,390,1280]){
        const context=await browser.newContext({viewport:{width,height:700},colorScheme:width===390?'dark':'light'})
        try{
          await serveShell(context,css)
          const now=new Date(),start=new Date(now.getTime()-60000).toISOString(),end=new Date(now.getTime()+3600000).toISOString()
          const cards=['first','second'].map((id,index)=>({materialId:id,activityKey:'DIRECT',redemptionDate:'2026-12-27',exposureId:'exposure-'+id,title:'物料 '+id,description:'原始比例海报',imageUrl:null,linkedActivityId:null,exchangeStartAt:start,exchangeEndAt:end,displayStartAt:start,displayEndAt:end,state:index?'UPCOMING':'ACTIVE',href:'/material-redemptions/'+id}))
          const shown=new Set<string>();let claims=0,dismissed=false,sold=false;const nonces:string[]=[];const retry=engine.name()==='chromium'&&width===320
          await context.route('**/api/material-redemptions/reminders**',async route=>{
            const req=route.request(),url=new URL(req.url())
            const respond=(data:object)=>route.fulfill({json:data})
            if(req.method()==='GET'){
              if(url.searchParams.has('exposure'))return respond({enabled:true,serverNow:new Date().toISOString(),items:cards.map(card=>({exposureId:card.exposureId,card:{...card,state:sold&&card.materialId==='first'?'SOLD_OUT':card.state}}))})
              return respond({enabled:true,serverNow:new Date().toISOString(),candidates:dismissed?[]:cards})
            }
            const data=req.postDataJSON()
            if(data.action==='claim'){claims++;nonces.push(data.nonce);if(retry&&claims===1)return route.fulfill({status:503,json:{ok:false}});return respond({enabled:true,cards})}
            if(data.action==='shown'){shown.add(data.exposureId);return respond({ok:true})}
            if(data.action==='dismiss'){dismissed=true;return respond({ok:true})}
            return respond({ok:true})
          })
          const page=await context.newPage()
          await page.goto('http://post-qa.test/')
          await page.addScriptTag({content:js})
          await page.getByText('正在操作').waitFor()
          await page.waitForTimeout(1400)
          assert.equal(claims,0)
          await page.getByText('释放操作').click()
          const popup=page.getByRole('dialog',{name:'物料兑换提醒'})
          await popup.waitFor({timeout:30000})
          await page.waitForFunction(()=>document.querySelector('[data-material-reminder-popup]')!==null)
          const firstDeadline=Date.now()+3500
          while(!shown.has('exposure-first')&&Date.now()<firstDeadline)await new Promise(resolve=>setTimeout(resolve,25))
          assert.equal(claims,retry?2:1);assert.equal(new Set(nonces).size,1);assert.deepEqual([...shown],['exposure-first'])
          const box=await popup.boundingBox();assert(box&&box.width<=width-16&&box.height<=684)
          // Reproduce a slow swipe that changes the active index at 55%
          // visibility, then only later reaches the real impression threshold.
          const track=popup.locator('article').first().locator('..')
          await track.evaluate(node=>{node.style.scrollSnapType='none';node.scrollLeft=node.clientWidth*.55})
          await popup.getByText('2 / 2').waitFor()
          await page.waitForFunction(()=>new Promise<boolean>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))
          assert.deepEqual([...shown],['exposure-first'],'midpoint is not an impression')
          await track.evaluate(node=>{node.scrollLeft=node.scrollWidth-node.clientWidth})
          await page.waitForFunction(()=>{const node=document.querySelector('[data-material-reminder-popup] article')?.parentElement;return Boolean(node&&Math.abs(node.scrollLeft-(node.scrollWidth-node.clientWidth))<2)},undefined,{timeout:3500})
          const deadline=Date.now()+3500
          while(!shown.has('exposure-second')&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25))
          assert.deepEqual([...shown].sort(),['exposure-first','exposure-second'])
          assert.equal(claims,retry?2:1)
          await track.evaluate(node=>{node.style.scrollSnapType=''})
          await popup.getByRole('button',{name:'上一项'}).click()
          await popup.getByText('1 / 2').waitFor()
          sold=true
          await popup.getByRole('button',{name:'已兑完',exact:true}).waitFor({timeout:9000})
          assert(await popup.getByRole('button',{name:'已兑完',exact:true}).isDisabled())
          await popup.getByRole('button',{name:'今日不再提醒'}).click()
          await popup.waitFor({state:'hidden'})
          await page.waitForTimeout(500)
          assert(dismissed);assert.equal(claims,retry?2:1)
          console.log('MATERIAL_REMINDER_COMPONENT_BROWSER_PASS',engine.name(),width)
        }finally{await context.close()}
      }
    }finally{await browser.close()}
  }
})
