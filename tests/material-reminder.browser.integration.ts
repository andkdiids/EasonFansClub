import assert from 'node:assert/strict'
import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {chromium,webkit,type Locator} from 'playwright'
import sharp from 'sharp'
import {getBeijingDateKey} from '../lib/beijing-time'
import {PUBLIC_COS_HOST} from '../lib/media-url'

const config=JSON.parse(readFileSync(process.env.MATERIAL_REMINDER_QA_SECRET_FILE||'', 'utf8'))
if(config.databaseUrl!=='mysql://root:material-popup-qa@127.0.0.1:33398/ecfc_material_popup_qa'||config.baseUrl!=='http://127.0.0.1:32208')throw Error('ISOLATED_QA_ONLY')
process.env.DATABASE_URL=config.databaseUrl
process.env.JWT_SECRET=config.jwtSecret
process.env.MOBILE_ACCESS_TOKEN_SECRET=config.mobileSecret
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
async function eventually(check:()=>Promise<boolean>,ms=45000){
  const until=Date.now()+ms
  while(Date.now()<until){if(await check())return;await sleep(300)}
  assert.fail('isolated browser assertion timeout')
}
async function verifyVisibleCover(img:Locator,source:string,carousel=false){
  await img.waitFor({state:'visible',timeout:20000})
  await eventually(async()=>img.evaluate((el,needsSlide)=>{
    const node=el as HTMLImageElement,rect=node.getBoundingClientRect()
    if(!node.complete||node.naturalWidth!==1440||node.naturalHeight!==960||rect.width<=0||rect.height<=0||getComputedStyle(node).objectFit!=='contain')return false
    if(!needsSlide)return true
    const track=node.closest('article')?.parentElement
    if(!track)return false
    const clip=track.getBoundingClientRect()
    return Math.min(rect.right,clip.right)-Math.max(rect.left,clip.left)>=rect.width*.98
  },carousel).catch(()=>false),20000)
  assert.equal(await img.getAttribute('src'),source)
  const shot=await img.screenshot({animations:'disabled'})
  const pixels=await sharp(shot).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  const {width,height,channels}=pixels.info
  const at=(x:number,y:number)=>Array.from(pixels.data.subarray((y*width+x)*channels,(y*width+x)*channels+3))
  const center=at(Math.floor(width/2),Math.floor(height/2)),corner=at(2,2)
  assert(center.every((v,i)=>Math.abs(v-[25,72,104][i])<15),'opaque synthetic artwork must render at center')
  assert(center.some((v,i)=>Math.abs(v-corner[i])>20),'transparent corner must show the background, not opaque artwork')
}
async function main(){
  const {prisma}=await import('../lib/prisma')
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  try{
    const [{db}]=await prisma.$queryRaw<Array<{db:string}>>`SELECT DATABASE() AS db`
    assert.equal(db,'ecfc_material_popup_qa')
    const output=join(process.env.RUNNER_TEMP||'artifacts','material-reminder-browser')
    mkdirSync(output,{recursive:true})
    for(const engine of [chromium,webkit]){
      // Only this isolated disposable fixture database: hide earlier tests'
      // cards to make the browser's expected batch deterministic.
      await prisma.materialRedemptionReminder.updateMany({data:{enabled:false}})
      const prefix='mrb-'+randomUUID().replace(/-/g,'').slice(0,12)
      const user=async(label:string,admin=false)=>prisma.user.create({data:{id:prefix+'-'+label,username:prefix+'-'+label,usernameNormalized:prefix+'-'+label,nickname:'isolated '+label,passwordHash:'fixture',points:500,status:'ACTIVE',...(admin?{role:'SUPER_ADMIN' as const}:{}),Profile:{create:{displayName:'isolated '+label}}}})
      const [admin,viewer,other]=await Promise.all([user('admin',true),user('viewer'),user('other')])
      const cookie=async(u:typeof viewer)=>({name:authCookieName,value:await createSessionToken(u),url:config.baseUrl})
      const adminCookie=await cookie(admin)
      const now=new Date(),date=getBeijingDateKey(now),midnight=new Date(date+'T00:00:00+08:00'),tomorrow=new Date(midnight.getTime()+86400000),nextDate=getBeijingDateKey(tomorrow)
      const cover='https://'+PUBLIC_COS_HOST+'/material-redemptions/'+prefix+'.webp'
      const create=async(title:string,upcoming=false)=>{
        const response=await fetch(config.baseUrl+'/api/admin/material-redemptions',{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie.name+'='+adminCookie.value},body:JSON.stringify({title,description:'isolated browser material',coverImageUrl:cover,instructions:'test',cost:7,stockTotal:3,perUserLimit:1,exchangeStartAt:(upcoming?tomorrow:midnight).toISOString(),exchangeEndAt:new Date(tomorrow.getTime()+86400000-1).toISOString(),redeemEndAt:new Date(tomorrow.getTime()+86400000-1).toISOString(),status:'PUBLISHED',redemptionRule:'DEFAULT',linkedActivityId:'',rules:[{type:'NONE',operator:'EQ',value:''}],reminder:{enabled:true,displayStartAt:date+'T00:00:00+08:00',displayEndAt:nextDate+'T23:59:00+08:00'}})})
        assert(response.ok,'isolated admin create '+response.status)
        const data=await response.json() as {material:{id:string;reminder:{preview:{imageUrl:string|null}}}}
        return data.material
      }
      const active=await create(prefix+' active'),upcoming=await create(prefix+' upcoming',true)
      // Resolve the exact public URL through the real isolated application. Do not
      // intercept its API or mistake the original COS URL for the actual image src.
      const detail=await fetch(config.baseUrl+'/api/material-redemptions/'+active.id)
      assert.equal(detail.status,200)
      const publicCover=(await detail.json() as {material:{coverImageUrl:string}}).material.coverImageUrl
      assert(publicCover&&publicCover!==cover)
      assert.equal(active.reminder.preview.imageUrl,publicCover)
      assert.equal(upcoming.reminder.preview.imageUrl,publicCover)
      const fixtureCover=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="960"><circle cx="720" cy="480" r="340" fill="#194868"/></svg>')).webp({lossless:true}).toBuffer()
      const meta=await sharp(fixtureCover).metadata()
      assert.equal(meta.width,1440);assert.equal(meta.height,960);assert.equal(meta.hasAlpha,true)
      const browser=await engine.launch()
      const dimensions=engine.name()==='webkit'?{width:390,height:760}:{width:1280,height:820}
      const context=await browser.newContext({viewport:dimensions,colorScheme:engine.name()==='webkit'?'dark':'light'})
      const concurrent=await browser.newContext({viewport:dimensions})
      try{
        await context.addCookies([await cookie(viewer)])
        await concurrent.addCookies([await cookie(viewer)])
        await context.route(publicCover,route=>route.fulfill({contentType:'image/webp',body:fixtureCover}))
        await concurrent.route(publicCover,route=>route.fulfill({contentType:'image/webp',body:fixtureCover}))
        if(engine.name()==='chromium'){
          const adminContext=await browser.newContext({viewport:{width:1280,height:1000}})
          try{
            await adminContext.addCookies([adminCookie])
            await adminContext.route(publicCover,route=>route.fulfill({contentType:'image/webp',body:fixtureCover}))
            const adminPage=await adminContext.newPage()
            await adminPage.goto(config.baseUrl+'/admin/material-redemptions',{waitUntil:'domcontentloaded',timeout:90000})
            // Admin is also an authenticated viewer. Close the real reminder
            // before starting editing; do not force-click through its backdrop.
            const adminPopup=adminPage.getByRole('dialog',{name:'物料兑换提醒'})
            await adminPopup.waitFor({state:'visible',timeout:90000})
            await adminPopup.getByRole('button',{name:'今日不再提醒',exact:true}).click()
            await adminPopup.waitFor({state:'detached'})
            await eventually(async()=>await prisma.materialReminderExposure.count({where:{userId:admin.id,materialId:{in:[active.id,upcoming.id]},dismissedAt:{not:null}}})===2)
            assert.equal(await prisma.materialReminderExposure.count({where:{userId:viewer.id}}),0,'admin close must not affect the other fixture account')
            const item=adminPage.locator('article').filter({has:adminPage.getByRole('heading',{name:prefix+' active',exact:true})})
            await item.getByRole('button',{name:'编辑',exact:true}).click({timeout:90000})
            const settings=adminPage.locator('[aria-label="兑换提醒弹窗设置"]')
            await settings.getByRole('button',{name:'预览提醒',exact:true}).click()
            const preview=adminPage.locator('[aria-label="兑换提醒预览"]')
            await verifyVisibleCover(preview.getByRole('img',{name:'物料提醒展示图'}),publicCover)
            await settings.screenshot({path:join(output,engine.name()+'-admin-preview.png'),animations:'disabled'})
          }finally{await adminContext.close()}
        }
        const page=await context.newPage()
        // Actual application root+route, no reminder API interception.
        await page.goto(config.baseUrl+'/material-redemptions',{waitUntil:'domcontentloaded',timeout:90000})
        const popup=page.getByRole('dialog',{name:'物料兑换提醒'})
        await popup.waitFor({state:'visible',timeout:90000})
        await eventually(async()=>await prisma.materialReminderExposure.count({where:{userId:viewer.id,materialId:{in:[active.id,upcoming.id]}}})===2)
        await eventually(async()=>await prisma.materialReminderExposure.count({where:{userId:viewer.id,shownAt:{not:null}}})===1)
        const geometry=await popup.boundingBox();assert(geometry&&geometry.width<=dimensions.width-16&&geometry.height<=dimensions.height-16)
        await verifyVisibleCover(popup.locator('article[aria-hidden="false"] img'),publicCover,true)
        await page.screenshot({path:join(output,engine.name()+'-initial.png'),animations:'disabled'})
        const secondary=await concurrent.newPage()
        await secondary.goto(config.baseUrl+'/material-redemptions',{waitUntil:'domcontentloaded',timeout:90000})
        await secondary.waitForTimeout(4500)
        assert.equal(await secondary.getByRole('dialog',{name:'物料兑换提醒'}).count(),0)
        // Real next-slide gesture/control and actual visible impression.
        await popup.getByRole('button',{name:'下一项'}).click()
        await eventually(async()=>await prisma.materialReminderExposure.count({where:{userId:viewer.id,shownAt:{not:null}}})===2)
        await verifyVisibleCover(popup.locator('article[aria-hidden="false"] img'),publicCover,true)
        await page.screenshot({path:join(output,engine.name()+'-second.png'),animations:'disabled'})
        // Return to whichever slide holds the actual active material.
        const activeButton=popup.locator('article[aria-hidden="false"]').getByRole('button',{name:'立即兑换',exact:true})
        if(!await activeButton.isVisible()){await popup.getByRole('button',{name:'上一项'}).click()}
        await activeButton.click({timeout:20000})
        await page.waitForURL('**/material-redemptions/'+active.id+'?reminder=*',{timeout:90000})
        await page.getByRole('button',{name:'确认兑换',exact:true}).click({timeout:90000})
        await page.getByRole('dialog').getByRole('button',{name:'确认兑换',exact:true}).click()
        await page.getByText('兑换成功',{exact:true}).waitFor({timeout:90000})
        await eventually(async()=>await prisma.materialReminderAttribution.count({where:{exposure:{userId:viewer.id,materialId:active.id}}})===1)
        assert.equal((await prisma.user.findUniqueOrThrow({where:{id:viewer.id}})).points,493)
        assert.equal(await prisma.materialRedemptionOrder.count({where:{materialId:active.id,userId:viewer.id}}),1)
        await page.reload({waitUntil:'domcontentloaded',timeout:90000})
        await page.waitForTimeout(3500)
        assert.equal(await popup.count(),0)
        // Fresh account gets its own claim, no cross-account prior impression.
        const fresh=await browser.newContext({viewport:dimensions})
        try{
          await fresh.addCookies([await cookie(other)])
          await fresh.route(publicCover,route=>route.fulfill({contentType:'image/webp',body:fixtureCover}))
          const p=await fresh.newPage()
          await p.goto(config.baseUrl+'/posts/new',{waitUntil:'domcontentloaded',timeout:90000})
          await p.locator('.post-composer-page').waitFor({timeout:90000})
          await p.waitForTimeout(3500)
          assert.equal(await p.getByRole('dialog',{name:'物料兑换提醒'}).count(),0)
          assert.equal(await prisma.materialReminderExposure.count({where:{userId:other.id}}),0)
          await p.goto(config.baseUrl+'/material-redemptions',{waitUntil:'domcontentloaded',timeout:90000})
          const dialog=p.getByRole('dialog',{name:'物料兑换提醒'})
          await dialog.waitFor({state:'visible',timeout:90000})
          await dialog.getByRole('button',{name:'今日不再提醒'}).click()
          await eventually(async()=>await prisma.materialReminderExposure.count({where:{userId:other.id,dismissedAt:{not:null}}})===2)
          await p.reload({waitUntil:'domcontentloaded',timeout:90000})
          await p.waitForTimeout(3500);assert.equal(await dialog.count(),0)
          // A newly published material must arrive while the same page remains online.
          const online=await create(prefix+' newly published')
          await dialog.waitFor({state:'visible',timeout:65000})
          await dialog.getByText(prefix+' newly published',{exact:true}).waitFor()
          await eventually(async()=>await prisma.materialReminderExposure.count({where:{userId:other.id,materialId:online.id}})===1)
          assert.equal(await prisma.materialReminderExposure.count({where:{userId:other.id}}),3)
          await p.evaluate(()=>window.dispatchEvent(new Event('ecfc:account-view-invalidated')))
          await dialog.waitFor({state:'hidden'})
          assert.equal((await prisma.user.findUniqueOrThrow({where:{id:other.id}})).points,500)
        }finally{await fresh.close()}
        console.log('MATERIAL_REMINDER_BROWSER_ENGINE_PASS',engine.name(),dimensions)
      }finally{await context.close();await concurrent.close();await browser.close()}
    }
    console.log('MATERIAL_REMINDER_REAL_BROWSER_PASS')
  }finally{await prisma.$disconnect()}
}
main().catch(error=>{console.error(error instanceof Error?error.message:'unknown');process.exitCode=1})
