import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle,productionCss,serveShell } from './fixtures/post-detail-harness'

async function run(){
 const code=await buildFixtureBundle(`
  import {createRoot} from 'react-dom/client'
  import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
  import PacketAdmin from './app/admin/redemption-codes/PacketAdmin'
  createRoot(document.querySelector('#root')).render(location.hash==='#admin'?<PacketAdmin frames={[]} badges={[{id:'badge-fixture',name:'新春勋章'}]}/>:<PacketClient/>)
 `)
 const themeOnly = process.env.PACKET_HISTORY_THEME_ONLY === '1'
 const dir=themeOnly?'artifacts/redemption-packet-history-theme':'artifacts/redemption-packet-v6'
 await mkdir(dir,{recursive:true})
 const css=await productionCss()
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch()
  try{
   for(const width of themeOnly?[390]:[320,390,1280]){
    const context=await browser.newContext({viewport:{width,height:800},reducedMotion:width===1280?'reduce':'no-preference',...(engine===chromium&&width===390?{recordVideo:{dir,size:{width,height:800}}}:{})})
    try{
     await serveShell(context,css+code.css)
     let claimCount=0
     let soldOutForOther=false
     let failedKey:string|undefined
     let lookups=0
     let adminCreated=false
     let adminEdited=false
     let adminPresentation={name:"后台配置测试",blessing:"愿所有好事都发生",description:"",theme:"VERMILION"}
     const past={id:'receipt-older',packet:{name:'昨日红包'},pointsAmount:31,createdAt:'2027-01-01T01:00:00Z'}
     await context.route('**/api/redemption-codes/packets*',async route=>{
       if(route.request().method()==='GET'){
         const receiptId=new URL(route.request().url()).searchParams.get('receiptId')
         if(receiptId) { assert.equal(receiptId,past.id); await route.fulfill({json:{name:past.packet.name,theme:'CHAMPAGNE',blessing:'祝你一路顺风',status:'SOLD_OUT',showClaims:true,endsAt:null,remaining:0,recipients:1,records:[{slot:1,nickname:'历史院友',createdAt:past.createdAt,pointsAmount:31,isSelf:true}],nextBefore:null,nextCursor:null}});return }
         await route.fulfill({json:{records:[past]}});return
       }
       const b=route.request().postDataJSON()
       if(b.password!=='新年快乐'){await route.fulfill({status:404,json:{message:'口令不正确'}});return}
       if(b.action==='DETAILS'){await route.fulfill({json:{name:'新年红包',status:'SOLD_OUT',showClaims:true,startsAt:'2026-12-31T16:00:00Z',endsAt:'2027-01-02T16:00:00Z',remaining:0,recipients:1,records:[{slot:1,nickname:'测试院友',createdAt:'2027-01-01T08:00:00Z',pointsAmount:27,isSelf:true}],luckySlot:1,luckyWinner:{nickname:'测试院友',pointsAmount:27},nextBefore:null,nextCursor:null}});return}
        if(b.action==='LOOKUP'){lookups++;await route.fulfill({json:{id:'fx',name:'新年红包',theme:'CHAMPAGNE',blessing:'愿所有好事都发生',status:soldOutForOther?'SOLD_OUT':'ACTIVE',startsAt:'2026-12-31T16:00:00Z',endsAt:'2027-01-02T16:00:00Z',remaining:4,recipients:0,perUser:1,mine:[],recentClaims:[]}});return}
       assert.ok(b.requestKey);claimCount++
       await new Promise(resolve=>setTimeout(resolve,500))
       if(width===390&&claimCount===1){failedKey=b.requestKey;await route.fulfill({status:503,contentType:'text/html',body:'<html>gateway unavailable</html>'});return}
       if(failedKey)assert.equal(b.requestKey,failedKey)
       await route.fulfill({json:{id:'receipt',status:'GRANTED',packetStatus:'SOLD_OUT',remaining:0,pointsAmount:27,reward:{type:'POINTS'},createdAt:'2027-01-01T01:00:00Z'}})
     })
     await context.route('**/api/admin/redemption-codes/packets*',async route=>{
       if(route.request().method()==='GET'){
        if(new URL(route.request().url()).searchParams.get('id')) {
         await route.fulfill({json:{count:1,rows:[{id:'historic',uid:7,nickname:'测试用户',createdAt:'2027-01-01T01:00:00Z',pointsAmount:27,status:'GRANTED',reward:{type:'POINTS'},journal:{pointsBusinessKey:'not-visible'}}]}});return
        }
        await route.fulfill({json:{packets:adminCreated?[{id:'fx',status:'ACTIVE',totalSlots:5,claimedSlots:1,failedCount:0,remainingBudget:27,totalBudget:101,allowEarlyEnd:true,...adminPresentation}]:[]}});return
       }
       const b=route.request().postDataJSON()
       if(route.request().method()==='PATCH') {
        assert.equal(b.action,'EDIT_PRESENTATION');assert.equal(b.id,'fx');assert.equal(b.presentation.theme,'CHAMPAGNE');assert.equal(b.presentation.blessing,'改过的祝福')
        adminPresentation=b.presentation;adminEdited=true
        await route.fulfill({json:{packet:{id:'fx'}}});return
       }
       assert.equal(b.expiryMode,'UNTIL_SOLD_OUT');assert.equal(b.startsAt,undefined);assert.equal(b.endsAt,undefined)
       assert.equal(b.reward.type,'MIXED_BADGE');assert.equal(b.reward.badgeId,'badge-fixture');assert.equal(b.reward.budget,27);assert.equal(b.blessing,'愿所有好事都发生')
       adminCreated=true
       await route.fulfill({status:201,json:{packet:{id:'fx'}}})
     })
     const page=await context.newPage()
     async function mount(hash:string){await page.goto('http://post-qa.test/'+hash);await page.addScriptTag({content:'window.__name = fn => fn'});await page.addScriptTag({content:code.js})}
     await mount('')
     await page.getByRole('button',{name:'领取记录',exact:true}).click()
     const backdrop = await page.locator('main').evaluate(el=>getComputedStyle(el).backgroundImage)
     assert.equal(await page.locator('main').getAttribute('data-theme'),'VERMILION')
     await page.getByRole('button',{name:/昨日红包/}).click()
     await page.getByText('历史院友（我）',{exact:true}).waitFor()
     await page.getByText('祝你一路顺风',{exact:true}).waitFor()
     assert.equal(await page.locator('main').getAttribute('data-theme'),'VERMILION','history details keep the list backdrop even for a champagne packet')
     assert.equal(await page.locator('main').evaluate(el=>getComputedStyle(el).backgroundImage),backdrop)
     assert.equal(await page.locator('.envelope').getAttribute('data-theme'),'VERMILION')
     assert.equal(await page.locator('.note').evaluate(el=>getComputedStyle(el).scrollbarWidth),'none')
     await page.getByRole('button',{name:'返回领取记录'}).click()
     await page.getByRole('button',{name:'返回红包'}).click()
     await page.getByLabel('红包口令').fill('wrong')
     await page.getByRole('button',{name:'开',exact:true}).click()
     await page.getByRole('alert').getByText('口令不正确').waitFor()
     await page.getByLabel('红包口令').fill('新年快乐')
     if(engine===chromium)await page.screenshot({path:dir+'/sealed-'+width+'.png',animations:'disabled'})
     await page.getByRole('button',{name:'开',exact:true}).click()
     await page.getByText('愿所有好事都发生',{exact:true}).waitFor()
     assert.equal(await page.getByText('进行中',{exact:true}).count(),0)
     assert.equal(await page.getByText('新年限定',{exact:true}).count(),0)
     assert.equal(await page.locator('main').getAttribute('data-theme'),'CHAMPAGNE')
     if(themeOnly) {
      console.info(engine.name()+' '+width+' history retains backdrop and direct packet keeps its own theme')
      continue
     }
     if(width!==1280)await page.waitForFunction(()=>document.querySelector('.envelope')?.getAttribute('data-pressing')==='true' && getComputedStyle(document.querySelector('.envelope')!).animationName.includes('paperWiggle'))
     if(width===390){await page.getByRole('alert').getByText('活动火爆，请稍后再试',{exact:true}).waitFor();assert.equal(await page.locator('.withdrawnCard').count(),0);await page.getByRole('button',{name:'开',exact:true}).click()}
     await page.getByText('27 挂号费',{exact:true}).waitFor()
     await page.waitForFunction(({ reduced })=>{const card=document.querySelector('.withdrawnCard');return Boolean(card && (reduced ? getComputedStyle(card).animationName==='none' : getComputedStyle(card).animationName.includes('withdrawCard')))}, { reduced:width===1280 })
     await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.lining')!).opacity)===1)
     assert.equal(await page.locator('.flap span').count(),2)
     assert.equal(await page.locator('.flap span').last().evaluate(el=>getComputedStyle(el).backgroundImage.includes('repeating-linear-gradient')),false)
     assert.equal(await page.locator('.envelope .contents').count(),0,'no repeated information remains on the envelope behind the card')
     const card=page.locator('.withdrawnCard')
     assert.equal(await card.count(),1)
     await card.evaluate(el=>el.setAttribute('data-test-card-instance','original'))
     assert.equal(await page.getByText('已抢光',{exact:true}).count(),0)
     await page.getByRole('button',{name:'查看详情',exact:true}).click()
     await page.locator('.withdrawnCard').getByRole('region',{name:'领取详情'}).getByText('测试院友（我）',{exact:true}).waitFor()
     assert.equal(await page.getByRole('dialog').count(),0)
     assert.equal(await card.getAttribute('data-test-card-instance'),'original')
     assert.equal(await page.locator('.receiptFace').count(),0)
     await page.waitForFunction(()=>{ const item=document.querySelector('.withdrawnCard'); if(!item) return false; const rect=item.getBoundingClientRect(); return Math.abs(rect.top+rect.height/2-innerHeight/2)<=3 })
     assert.equal(await page.locator('.claims svg').count(),1)
     assert.equal(await page.locator('.lucky').count(),0,'self-winner must not be repeated in a separate banner')
     assert.equal(lookups,1,'busy responses must not trigger a follow-up lookup storm')
     await page.screenshot({path:dir+'/detail-'+engine.name()+'-'+width+'.png',animations:'disabled'})
     await page.getByRole('button',{name:'返回红包'}).click()
     assert.equal(await card.getAttribute('data-test-card-instance'),'original')
     assert.equal(claimCount,width===390?2:1)
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
     if(engine===chromium)await page.screenshot({path:dir+'/packet-'+width+'.png',animations:'disabled'})
     soldOutForOther=true
     await mount('')
     await page.getByLabel('红包口令').fill('新年快乐')
     await page.getByRole('button',{name:'开',exact:true}).click()
     await page.getByText('已抢光',{exact:true}).waitFor()
     await page.getByRole('button',{name:'查看详情'}).waitFor()
     if(engine===chromium)await page.screenshot({path:dir+'/sold-out-'+width+'.png',animations:'disabled'})
     if(width===1280){
      await mount('#admin')
      await page.getByLabel('红包名称').fill('后台配置测试')
      await page.getByLabel('红包口令').fill('隔离输入')
      await page.getByLabel('红包祝福语').fill('愿所有好事都发生')
      assert.equal(await page.locator('input[type=datetime-local]').count(),0)
      await page.getByLabel('红包总份数').fill('5')
      await page.getByLabel('奖励类型').selectOption('MIXED_BADGE')
      await page.getByLabel('普通红包预算').fill('27')
      await page.getByLabel('指定勋章').selectOption('badge-fixture')
      await page.getByText(/这 74 另行预留/).waitFor()
      await page.getByLabel('每份最低额').fill('3')
      await page.getByLabel('每份最高额').fill('8')
      if(engine===chromium)await page.screenshot({path:dir+'/admin.png',fullPage:true})
      await page.getByRole('button',{name:'保存红包'}).click()
      await page.getByRole('status').getByText('红包已保存').waitFor()
      assert.equal(adminCreated,true)
      await page.getByRole('button',{name:'编辑红包',exact:true}).click()
      const form=page.getByRole('form',{name:'编辑红包'})
      await form.getByLabel('祝福语',{exact:true}).fill('改过的祝福')
      await form.locator('select[name=theme]').selectOption('CHAMPAGNE')
      await form.getByRole('button',{name:'保存修改'}).click()
      await page.getByRole('status').getByText('红包已更新').waitFor()
      assert.equal(adminEdited,true)
      await page.getByRole('button',{name:'查看领取明细',exact:true}).click()
      await page.getByText('测试用户',{exact:true}).waitFor()
      assert.equal(await page.locator('.packetActions').evaluate(el=>getComputedStyle(el).display),'flex')
      assert.equal(await page.getByText('not-visible',{exact:false}).count(),0)
      if(engine===chromium)await page.screenshot({path:dir+'/admin-managed.png',fullPage:true})
     }
     console.log(engine.name(),width,'packet UI verified')
    }finally{await context.close()}
   }
  }finally{await browser.close()}
 }
}
void run().catch(e=>{ console.error(e);process.exitCode=1 })
