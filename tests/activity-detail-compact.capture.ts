import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

async function run() {
  const stubs = new Map(Object.entries({
    'components/activities/ActivityRegistrationButton.tsx': 'export const ActivityRegistrationButton=()=> <section aria-label="报名信息" style={{minHeight:100}}>立即报名</section>',
    'components/activities/ActivityShareButton.tsx': 'export const ActivityShareButton=()=>null',
    'components/activities/ActivityBenefits.tsx': 'export const ActivityBenefits=()=> <div style={{minHeight:380}}>报名福利</div>',
    'components/activities/TopicActivityFormParticipation.tsx': 'export const TopicActivityFormParticipation=()=>null',
    'components/activities/TopicActivityV2Panel.tsx': 'export const TopicActivityV2Panel=()=>null',
    'components/activities/TopicActivityV2LotteryPublic.tsx': 'export const TopicActivityV2LotteryPublic=()=>null',
  }).map(([path, source])=>[resolve(path), source]))
  const code = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import {ActivityDetailView} from './components/activities/ActivityDetailView'
    const hasCover=location.hash !== '#no-cover'
    const activity={id:'fixture',type:'ONLINE',status:'PUBLISHED',title:'天使的礼物 · 直播抽奖',coverUrl:hasCover?'/poster.svg':null,description:'这是活动正文。\\n'.repeat(30),publishedAt:'2026-12-15T10:00:00Z',startsAt:'2027-01-04T05:30:00Z',endsAt:'2027-01-04T06:30:00Z',registrationEndAt:'2026-12-31T15:59:00Z',organizer:'私家E院'}
    const lotteries=location.hash==='#no-lottery'?[]:[{id:'draw',status:'SCHEDULED',title:'参与奖',drawAt:'2027-01-04T05:27:00Z',prizes:[{id:'prize',name:'挂号费奖励',tierName:'一等奖',quantity:270,prizeType:'VIRTUAL',virtualPrizeType:'REGISTRATION_FEE',registrationFeeAmount:77,winners:[]}]}]
    createRoot(document.querySelector('#root')).render(<ActivityDetailView activity={activity} initialRegistrationState="OPEN" lotteries={lotteries} benefits={[{}]} />)
  `,stubs)
  await mkdir('artifacts/activity-detail-compact',{recursive:true})
  const css = await productionCss()
  for (const engine of [chromium,webkit]) {
    const browser = await engine.launch()
    try {
      for (const [width,height,variant] of [[320,640,''],[390,720,''],[1280,720,''],[1920,911,''],[1280,720,'#no-cover'],[390,720,'#no-lottery']] as const) {
        const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'})
        try {
          await serveShell(context,css+code.css+'\nbody{padding:24px 14px}')
          await context.route('**/poster.svg*',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1800"><rect width="900" height="1800" fill="seagreen"/></svg>'}))
          const page=await context.newPage()
          await page.goto('http://post-qa.test/'+variant)
          await page.addScriptTag({content:'window.__name = fn => fn;'})
          await page.addScriptTag({content:code.js})
          const story=page.getByRole('heading',{name:'活动详情',exact:true})
          const draw=page.getByRole('heading',{name:'活动抽奖',exact:true})
          await story.waitFor()
          const jumps=page.getByRole('navigation',{name:'活动内容导航'})
          const storyLink=jumps.getByRole('link',{name:'活动详情'})
          const storyBox=await story.boundingBox()
          assert.ok(storyBox)
          if(width>=1024){
            assert.ok(storyBox.y<500,'article begins within first desktop screen')
            const drawBox=await draw.boundingBox()
            assert.ok(drawBox && drawBox.y<500 && Math.abs(drawBox.y-storyBox.y)<55,'lottery starts beside the article')
          } else {
            const linkBox=await storyLink.boundingBox()
            assert.ok(linkBox && linkBox.y<height-30,'mobile shortcut appears in first viewport')
          }
          if(variant==='#no-lottery') assert.equal(await jumps.getByRole('link',{name:'活动抽奖'}).count(),0)
          else {
            assert.ok(await page.getByText('77 挂号费',{exact:true}).count())
            await jumps.getByRole('link',{name:'活动抽奖'}).click()
            await page.waitForURL('**/#activity-lottery')
          }
          await storyLink.click()
          await page.waitForURL('**/#activity-description-fixture')
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
          if(engine===chromium && variant==='' && [390,1920].includes(width)){
            await page.evaluate(()=>scrollTo(0,0))
            await page.screenshot({path:'artifacts/activity-detail-compact/'+width+'.png'})
          }
          console.log(engine.name(),width,height,variant||'poster',Math.round(storyBox.y))
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
}
void run().catch(error=>{console.error(error);process.exitCode=1})
