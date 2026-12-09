import assert from 'node:assert/strict'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'
import { toPublicDecorationPack, builtinDecorationAssets, type DecorationPreferenceInput } from '../lib/site-decoration'
import { christmasDecorationDraft } from '../lib/site-decoration-christmas'

const source = `
import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {DecorationProvider} from './components/decorations/DecorationProvider'
import {DecorationSlot} from './components/decorations/DecorationSlot'
import {DecorationSnow} from './components/decorations/DecorationSnow'
import {DecorationSettings} from './components/decorations/DecorationSettings'
import {DecorationAdmin} from './components/decorations/DecorationAdmin'
import {usePathname,useRouter} from 'next/navigation'
function Shell(){
  const pathname=usePathname(),router=useRouter()
  const [count,setCount]=useState(0)
  const [modal,setModal]=useState(false)
  return <><DecorationSnow /><header data-original-navbar style={{height:56,position:'relative'}}><DecorationSlot name="desktop-topbar"/><DecorationSlot name="mobile-topbar"/><button onClick={()=>setCount(count+1)}>原导航 {count}</button><button onClick={()=>router.push('/games/want-listen/play')}>开始游戏</button><button onClick={()=>router.push('/settings/decoration')}>打开设置</button><button onClick={()=>router.push('/admin/decoration')}>后台主题</button><button onClick={()=>setModal(true)}>打开弹窗</button></header>
  {pathname==='/settings/decoration' ? <DecorationSettings/> : pathname==='/admin/decoration' ? <DecorationAdmin initial={window.__admin}/> : <main style={{minHeight:2100,position:'relative'}}><DecorationSlot name="home"/><h1>{pathname.includes('/play')?'游戏进行中':'原首页'}</h1><input aria-label="原输入框" /></main>}
  {modal&&<section role="dialog" aria-label="原弹窗" style={{position:'fixed',inset:'20% 12%',zIndex:90,background:'white'}}><DecorationSlot name="dialog-corner"/><input aria-label="弹窗输入框"/><button onClick={()=>setModal(false)}>关闭弹窗</button></section>}</>
}
createRoot(document.getElementById('root')).render(<DecorationProvider initial={window.__initial} viewerId="test-reviewer"><Shell/></DecorationProvider>)
`
const nav = `
import {useSyncExternalStore} from 'react'
const subscribe=(fn)=>{window.addEventListener('fixture-route',fn);return ()=>window.removeEventListener('fixture-route',fn)}
export const usePathname=()=>useSyncExternalStore(subscribe,()=>location.pathname)
export const useRouter=()=>({push:(url)=>{history.pushState(null,'',url);window.dispatchEvent(new Event('fixture-route'))}})
`
test('real user settings, original input/modal, safe artwork, single Canvas and admin preview on two engines',{skip:process.env.HOLIDAY_QA!=='1',timeout:150_000},async()=>{
  const bundle=await buildFixtureBundle(source,new Map([[resolve('tests/fixtures/next-navigation-stub.ts'),nav]]))
  const stylesheet=await readFile('app/site-decoration.css','utf8')
  const pack={...christmasDecorationDraft(new Date('2026-12-10T00:00:00Z')),status:'PUBLISHED' as const,revision:1}
  const active=toPublicDecorationPack(pack)
  const assets=Object.entries(builtinDecorationAssets).map(([id,url])=>({id,url}))
  const base={preference:{mode:'PACK' as const,packId:pack.id,selectedAt:pack.startsAt,...{snow:true,lights:true,nav:true,density:'STANDARD' as const}},activePack:active,availablePacks:[active],assets,nextBoundaryAt:null}
  const evidence=process.env.ECFC_QA_EVIDENCE
  for(const [engine,width] of [[chromium,1280],[webkit,390]] as const){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width,height:810},...(evidence?{recordVideo:{dir:evidence}}:{})})
      const page=await context.newPage()
      page.setDefaultTimeout(8000)
      const errors:string[]=[]
      page.on('pageerror',(reason)=>errors.push(reason.message))
      let saves=0
      let stored:DecorationPreferenceInput={mode:'PACK',packId:pack.id,snow:true,lights:true,nav:true,density:'STANDARD'}
      const snapshot=()=>({...base,preference:{...stored,...(stored.mode==='PACK'?{selectedAt:pack.startsAt}:{})},activePack:stored.mode==='CLASSIC'?null:active})
      await context.route('http://holiday-qa.test/**',async route=>{
        const path=new URL(route.request().url()).pathname
        if(path==='/api/profile/decoration'){
          if(route.request().method()==='PATCH'){stored=route.request().postDataJSON();saves++}
          return route.fulfill({json:snapshot()})
        }
        if(path.startsWith('/decorations/christmas/'))return route.fulfill({contentType:'image/svg+xml',body:await readFile('public'+path,'utf8')})
        if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f4f7f8;color:#23323c;font-family:sans-serif}button{position:relative;z-index:30}'+stylesheet+'</style></head><body><div id="root"></div><script>window.__initial='+JSON.stringify(snapshot())+';window.__admin='+JSON.stringify({packs:[pack],runtime:{revision:1,defaultPackId:pack.id},assets})+';'+bundle.js+'</script></body></html>'})
        return route.fulfill({status:404,body:''})
      })
      await page.goto('http://holiday-qa.test/')
      const canvas=page.locator('[data-decoration-snow="live"]')
      await page.locator('[data-snow-running="true"]').waitFor()
      assert.equal(await canvas.count(),1)
      const navbar=page.locator('[data-original-navbar]')
      const visibleSlot=page.locator('[data-decoration-slot="'+(width===390?'mobile-topbar':'desktop-topbar')+'"]').first()
      const firstAsset = visibleSlot.locator('img').first()
      await firstAsset.waitFor()
      await page.waitForFunction((slot)=>document.querySelector('[data-decoration-slot="'+slot+'"] img') instanceof HTMLImageElement && (document.querySelector('[data-decoration-slot="'+slot+'"] img') as HTMLImageElement).naturalWidth>0,width===390?'mobile-topbar':'desktop-topbar')
      assert.equal(await visibleSlot.evaluate((node)=>getComputedStyle(node).pointerEvents),'none')
      await page.getByRole('button',{name:'原导航 0'}).click()
      await page.getByRole('button',{name:'原导航 1'}).waitFor()
      assert.equal(Math.round((await navbar.boundingBox())?.height??0),56)
      await page.getByRole('textbox',{name:'原输入框'}).fill('证明不挡输入')
      await page.getByRole('button',{name:'打开弹窗'}).click()
      await page.getByRole('textbox',{name:'弹窗输入框'}).fill('弹窗正常')
      await page.getByRole('button',{name:'关闭弹窗'}).click()
      assert.equal(await page.getByRole('dialog').count(),0)
      if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-shell.png')})
      await page.getByRole('button',{name:'开始游戏'}).click()
      await page.getByRole('heading',{name:'游戏进行中'}).waitFor()
      assert.equal(await canvas.count(),0)
      await page.getByRole('button',{name:'打开设置'}).click()
      await page.getByRole('heading',{name:'主题装扮',exact:true}).waitFor()
      assert.equal(await canvas.count(),1)
      await page.emulateMedia({reducedMotion:'reduce'})
      await page.locator('[data-snow-running="false"]').waitFor()
      await page.emulateMedia({reducedMotion:'no-preference'})
      await page.locator('[data-snow-running="true"]').waitFor()
      await page.getByRole('checkbox',{name:'导航栏装饰'}).uncheck()
      assert.equal(await visibleSlot.count(),0)
      await page.getByRole('checkbox',{name:'飘雪'}).uncheck()
      assert.equal(await canvas.count(),0)
      await page.getByRole('checkbox',{name:'灯串动画'}).uncheck()
      await page.getByRole('combobox',{name:'特效强度'}).selectOption('RICH')
      await page.waitForFunction(()=>!document.querySelector('[role=status]')?.textContent?.includes('正在保存'))
      assert.ok(saves>0)
      assert.equal(stored.snow,false)
      assert.equal(stored.lights,false)
      assert.equal(stored.nav,false)
      assert.equal(stored.density,'RICH')
      await page.getByRole('button',{name:'恢复经典默认'}).click()
      await page.waitForFunction(()=>!document.querySelector('[role=status]')?.textContent?.includes('正在保存'))
      assert.equal(stored.mode,'CLASSIC')
      assert.equal(await navbar.evaluate(el=>el.getBoundingClientRect().height),56)
      assert.equal(await page.locator('[data-decoration-slot]').count(),0)
      if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-settings.png')})
      await page.getByRole('button',{name:'后台主题'}).click()
      await page.getByRole('heading',{name:'主题装扮管理'}).waitFor()
      await page.getByRole('button',{name:'高级设置'}).click()
      await page.getByRole('button',{name:'圣诞主题模板'}).click()
      const visual=page.locator('.sd-preview')
      const item=visual.locator('[data-decoration-slot="desktop-topbar"] .sd-placement').first()
      await item.waitFor()
      const old=await item.evaluate((el)=>getComputedStyle(el).getPropertyValue('--sd-width'))
      await page.getByLabel('宽度',{exact:true}).first().fill('160')
      assert.notEqual(await item.evaluate((el)=>getComputedStyle(el).getPropertyValue('--sd-width')),old)
      await page.getByRole('button',{name:'移动端',exact:true}).click()
      await page.getByRole('button',{name:'深色',exact:true}).click()
      assert.equal(await visual.getAttribute('data-preview-device'),'MOBILE')
      assert.equal(await visual.getAttribute('data-preview-scheme'),'MIDNIGHT')
      assert.ok(await visual.locator('[data-decoration-slot="mobile-topbar"] img').count()>0)
      assert.equal(await canvas.count(),0)
      assert.equal((await page.evaluate(()=>document.documentElement.scrollWidth))<=width,true)
      if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-admin-mobile-dark.png'),fullPage:true})
      assert.deepEqual(errors,[])
      await context.close()
    }finally{await browser.close()}
  }
})

const shellSource = `
import { createRoot } from 'react-dom/client'
import { usePathname } from 'next/navigation'
import { Topbar } from './components/layout/Topbar'
import { HomeHero } from './components/HomeHero'
import { Sidebar } from './components/layout/Sidebar'
import { MobileNavigation } from './components/layout/MobileNavigation'
import { DecorationProvider } from './components/decorations/DecorationProvider'
import { DecorationSlot } from './components/decorations/DecorationSlot'
import { DecorationSnow } from './components/decorations/DecorationSnow'
import { DecorationAdmin } from './components/decorations/DecorationAdmin'
const user={ id:'seasonal-demo', nickname:'示例账户',uid:1,avatarUrl:null,equippedBadges:[] }
const growth={ level:1,levelName:'观察期',experience:0,levelRequiredExperience:100,remainingExperience:100,nextLevelRequiredExperience:100, nextLevelName:'好转期' }
const features=[{featureKey:'daily-prescription',href:'/games/daily-prescription',label:'每日处方',icon:'calendar',showInCenter:true}]
function DemoForum(){
  const cards=[['写给冬天的歌','text'],['光线落在海边','photo'],['周末听什么唱片','record'],['一份冬日歌单','record'],['沿途看到的彩色街道','photo'],['一起分享最喜欢的一句','text']]
  return <main className="qa-forum">
    <div className="qa-forum-title"><h1>私家E院</h1><button>草稿箱</button><button aria-label="发帖">＋</button></div>
    <label className="qa-forum-search"><input aria-label="广场搜索" placeholder="搜索帖子" /></label>
    <div className="qa-forum-tabs"><span>全部</span><span>公告区</span><strong>推荐</strong><span>最新</span><span>热门</span></div>
    <div className="qa-forum-grid">{cards.map(([title,style],i)=><article key={title}><div className={"qa-cover qa-cover-"+style} aria-hidden="true">
      {style==="text"?<><small>私家E院 / ECFC</small><strong>{title}</strong></>:<i />}</div>
      <div className="qa-forum-copy"><small>精选 · 日常</small><h2>{title}</h2><span>示例内容 {i+1}</span></div></article>)}</div>
  </main>
}
function Screen(){
  const admin=usePathname()==='/admin/decoration'
  const homepage=usePathname()==='/community'
  return <><DecorationSnow />{admin ? <DecorationAdmin initial={window.__admin}/> : window.__guest ?
    <main className="sd-anchor" style={{minHeight:640}}><DecorationSlot name="home"/><h1>访客页面</h1></main> :
    <div className="app-shell">
      <Sidebar user={user} growth={growth} logoUrl={null} unreadCount={0} canAccessAdmin={false} ecenterFeatures={features}/>
      <div className="app-main-area"><Topbar user={user} logoUrl={null} canAccessAdmin={false}/>
        <div className="app-page-content">{homepage?<><HomeHero slides={[]} siteName="私家E院" buttonColor="#2075f4" styleConfig={{}} defaultTitle="私家E院" defaultSubtitle="好想唱一阕歌，叫你认清我。"/><DemoForum /></>:<DemoForum />}<div style={{height:72,position:"relative"}}><DecorationSlot name="home" /></div></div>
      </div>
      <MobileNavigation unreadCount={0} canAccessAdmin={false} ecenterFeatures={features}/>
    </div>}</>
}
createRoot(document.getElementById("root")).render(<DecorationProvider initial={window.__initial} sitewide viewerId={window.__guest?null:user.id} personalPreference={window.__personal}><Screen /></DecorationProvider>)
`

test('actual chrome and admin: activate once for a logged-out tab and a different open client, scope controls and artwork',{skip:process.env.HOLIDAY_QA!=='1',timeout:180_000},async()=>{
  const bundle=await buildFixtureBundle(shellSource,new Map([[resolve('tests/fixtures/next-navigation-stub.ts'),nav]]))
  const stylesheet=(await productionCss())+'\n'+await readFile('app/site-decoration.css','utf8')
  const forumCSS='.qa-forum{width:min(1080px,100%);padding:14px;margin:auto}.qa-forum-title{display:flex;gap:8px;align-items:center}.qa-forum-title h1{margin:0 auto 0 0;font-weight:800;font-size:23px}.qa-forum-title button{padding:6px 9px;border:1px solid var(--border);background:var(--surface);border-radius:7px}.qa-forum-search{display:flex;margin:12px 0}.qa-forum-search input{width:100%;padding:10px 12px;background:var(--surface);border:1px solid var(--border);border-radius:20px}.qa-forum-tabs{display:flex;gap:14px;padding:8px 0 13px;min-width:0;white-space:nowrap;overflow:hidden;color:var(--foreground-muted)}.qa-forum-tabs strong{color:var(--primary)}.qa-forum-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:start;gap:10px}.qa-forum-grid article{overflow:hidden;border:1px solid var(--border);background:var(--surface);border-radius:8px}.qa-cover{min-height:135px;aspect-ratio:4/3;position:relative;display:grid;place-content:center;text-align:center;overflow:hidden}.qa-cover-text{aspect-ratio:3/4;background:#282532;color:#fff2da;gap:16px;padding:12px}.qa-cover-text small{font-size:8px}.qa-cover-text strong{font-size:19px}.qa-cover-record{background:#eee3cf}.qa-cover-record i{border-radius:50%;width:90px;height:90px;background:radial-gradient(circle,#cb5a54 0 17%,#201b23 19% 100%);box-shadow:0 0 0 5px #524b50}.qa-cover-photo{background:linear-gradient(158deg,#d4bbb2 8%,#d0a37a 40%,#5f8f94 41%,#386777 80%)}.qa-cover-photo i{position:absolute;inset:auto 0 20%;height:20%;background:linear-gradient(160deg,transparent 0 25%,#749398 26% 54%,transparent 55% 100%)}.qa-forum-copy{padding:9px}.qa-forum-copy small{color:var(--primary);font-size:10px}.qa-forum-copy h2{font-size:14px;font-weight:750;margin:4px 0 9px}.qa-forum-copy span{font-size:10px;color:var(--foreground-muted)}@media(max-width:767px){.qa-forum-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}'
  const artDir=process.env.ECFC_QA_EVIDENCE
  const pack={...christmasDecorationDraft(new Date(Date.now()-60_000)),endsAt:new Date(Date.now()+3_600_000).toISOString(),status:'PUBLISHED' as const,revision:2}
  const active=toPublicDecorationPack(pack)
  const assets=Object.entries(builtinDecorationAssets).map(([id,url])=>({id,url}))
  for(const [engine,width,scheme] of [[chromium,1440,'day'],[webkit,390,'midnight'],[chromium,320,'day']] as const){
    const browser=await engine.launch()
    try {
      let live=false, revision=0, updates=0, imports=0, saves=0, publicCalls=0, personalCalls=0, establishedBoundary:string|null=null, failPublic=false
      const errors:string[]=[]
      const fixtureState=()=>({pack:active,assets,settings:{packs:[pack],assets,runtime:{revision,defaultPackId:live?pack.id:null}}})
      const snapshot=()=>({preference:{mode:'AUTO',snow:true,lights:true,nav:true,density:'STANDARD'},activePack:live?active:null,availablePacks:[],assets:live?assets:[],nextBoundaryAt:establishedBoundary})
      const createContext=async()=>{
        const c=await browser.newContext({viewport:{width,height:850},colorScheme:scheme==='midnight'?'dark':'light'})
        await c.route('http://holiday-site.test/**',async route=>{
          const url=new URL(route.request().url())
          if(url.pathname==='/api/site-decoration'){ publicCalls++;return failPublic?route.fulfill({status:503,json:{}}):route.fulfill({json:snapshot()}) }
          if(url.pathname==='/api/profile/decoration'){ personalCalls++;return route.fulfill({status:401,json:{}}) }
          if(url.pathname==='/api/admin/decoration'){
            if(route.request().method()==='GET')return route.fulfill({json:fixtureState().settings})
            const body=route.request().postDataJSON()
            if(body.action==='APPLY_CHRISTMAS_ART'){imports++;return route.fulfill({json:{id:pack.id}})}
            if(body.action==='SAVE'){saves++;return route.fulfill({json:{id:pack.id}})}
            if(!['SET_DEFAULT','ENABLE_OFFICIAL_CHRISTMAS'].includes(body.action)||body.revision!==revision)return route.fulfill({status:409,json:{}})
            live=body.action==='ENABLE_OFFICIAL_CHRISTMAS'||body.id===pack.id;updates++;revision++;return route.fulfill({json:{id:body.id}})
          }
          if(url.pathname.startsWith('/decorations/christmas/'))return route.fulfill({contentType:'image/svg+xml',body:await readFile('public'+url.pathname,'utf8')})
          if(!route.request().isNavigationRequest())return route.fulfill({status:404,body:''})
          const guest=url.searchParams.has('guest')
          const mode=url.searchParams.has('classic')?'CLASSIC':url.searchParams.has('legacy')?'PACK':'AUTO'
          const props='window.__guest='+guest+';window.__initial='+JSON.stringify(snapshot())+';window.__admin='+JSON.stringify(fixtureState().settings)+';window.__personal='+JSON.stringify({mode,packId:'another-personal-pack',selectedAt:pack.startsAt,snow:true,lights:true,nav:true,density:'STANDARD'})+';'
          return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+scheme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+stylesheet+forumCSS+'</style></head><body><div id="root"></div><script>'+props+bundle.js+'</script></body></html>'})
        })
        return c
      }
      const browserA=await createContext(), clientB=await createContext()
      const open=async(context:Awaited<ReturnType<typeof createContext>>,path:string)=>{
        const page=await context.newPage()
        page.setDefaultTimeout(10_000)
        page.on('pageerror',error=>errors.push(error.message))
        // Model two concurrently visible browser windows: some headless engines instead
        // mark all but the most recent page hidden, which prevents the passive refresh by design.
        await page.addInitScript("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'})")
        await page.goto('http://holiday-site.test'+path)
        return page
      }
      const admin=await open(browserA,'/admin/decoration')
      const guest=await open(browserA,'/community?guest')
      const normal=await open(clientB,'/forum?legacy')
      const wrapId=width<600?'christmas-v7-mobile-face':'christmas-v7-desktop-a-face'
      const artwork='[data-decoration-asset="'+wrapId+'"][data-decoration-plane="face"] img'
      const beam='[data-decoration-slot="'+(width<600?'mobile-topbar':'desktop-topbar')+'"] [data-decoration-asset="christmas-v6-beam"] img'
      const guestArtwork='[data-decoration-asset="christmas-v2-hero"] img'
      const railSlot=width<600?'mobile-topbar':'desktop-topbar'
      const visibleRail=normal.locator('[data-decoration-slot="'+railSlot+'"] '+artwork)
      await normal.locator('.qa-forum').getByRole('heading',{name:'私家E院'}).waitFor()
      await guest.getByRole('heading',{name:'访客页面'}).waitFor()
      assert.equal(await normal.locator(artwork).count(),0)
      assert.equal(await normal.locator(beam).count(),0,'classic header has no seasonal paint')
      if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-before.png')})
      assert.equal(await admin.locator('input[type=file],input[type=number]').count(),0,'ready-made experience needs neither upload nor numeric config')
      await admin.getByRole('button',{name:'预览圣诞装扮'}).click()
      await admin.getByRole('button',{name:'手机预览'}).click()
      assert.equal(await admin.locator('.sd-preview').getAttribute('data-preview-device'),'MOBILE')
      assert.equal(updates,0,'preview does not publish')
      await admin.getByRole('button',{name:'收起圣诞预览'}).click()
      await admin.getByRole('button',{name:'发布并开启全站圣诞装扮'}).click()
      await admin.getByText('当前生效：'+pack.name).waitFor()
      assert.equal(updates,1)
      await guest.locator(guestArtwork).waitFor()
      assert.equal(await guest.locator('[data-decoration-snow="live"]').count(),1)
      await normal.bringToFront()
      await normal.evaluate(()=>window.dispatchEvent(new Event('focus')))
      await visibleRail.waitFor()
      assert.equal(await normal.locator('[data-decoration-snow="live"]').count(),1)
      const slot=width<600?'mobile-logo':'desktop-logo'
      const hat=normal.locator('[data-decoration-slot="'+slot+'"] [data-decoration-asset="christmas-v6-cap"] img')
      await hat.waitFor()
      assert.equal(await hat.evaluate((img:HTMLImageElement)=>img.naturalWidth>0 && getComputedStyle(img).pointerEvents==='none'),true)
      const [hatBox,railBox,topbarBox]=await Promise.all([hat.boundingBox(),visibleRail.boundingBox(),normal.locator('.app-topbar').boundingBox()])
      assert.ok(hatBox&&railBox&&topbarBox)
      const brandIcon=await normal.locator((width<600?'.app-topbar-brand':'.sidebar-brand')+' .ecfc-brand-icon').boundingBox()
      assert.ok(brandIcon && Math.abs(hatBox.x+hatBox.width*.43-brandIcon.x-brandIcon.width/2)<2 && hatBox.y>=0 && hatBox.y+hatBox.height<=brandIcon.y+7,'center the optical brim over the original icon without clipping')
      assert.ok(hatBox.width>=20 && railBox.height>=topbarBox.height*.75,'the wrap descends into the header rather than staying at its top edge')
      const wood=normal.locator(beam)
      await wood.waitFor()
      assert.equal(await wood.evaluate(async (img:HTMLImageElement)=>{await img.decode();return img.naturalWidth>0&&getComputedStyle(img).pointerEvents==='none'}),true)
      const toggle=normal.locator('.app-topbar-theme-toggle button')
      const originalLabel=scheme==='midnight'?'切换到日间主题':'切换到深夜主题'
      await normal.waitForFunction((label)=>document.querySelector('.app-topbar-theme-toggle button')?.getAttribute('aria-label')===label,originalLabel)
      await toggle.click()
      assert.equal(await normal.locator('html').getAttribute('data-theme'),scheme==='midnight'?'day':'midnight')
      await toggle.click()
      assert.equal(await normal.locator('html').getAttribute('data-theme'),scheme)
      const contrast=await wood.evaluate(async (img:HTMLImageElement)=>{
        await img.decode()
        const bw=img.getBoundingClientRect(),canvas=document.createElement('canvas')
        canvas.width=Math.ceil(bw.width);canvas.height=Math.ceil(bw.height)
        const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0,canvas.width,canvas.height)
        const helpers={luminance(rgb:number[]){return rgb.slice(0,3).map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)},ratio(selector:string){
          const target=document.querySelector<HTMLElement>(selector)
          if(!target||!target.getClientRects().length)return null
          const b=target.getBoundingClientRect(),x=Math.round(b.x+b.width/2-bw.x),y=Math.round(b.y+b.height/2-bw.y)
          const bg=[...ctx.getImageData(x,y,1,1).data],style=getComputedStyle(target),fg=(style.color.match(/[\d.]+/g)??[]).map(Number)
          const opacity=Number(style.opacity)
          const visibleFg=fg.slice(0,3).map((n,i)=>n*opacity+bg[i]*(1-opacity))
          const l1=helpers.luminance(visibleFg),l2=helpers.luminance(bg)
          return (Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)
        }}
        return {toggle:helpers.ratio('.app-topbar-theme-toggle button span'),brand:helpers.ratio('.app-topbar-brand strong'),subtitle:helpers.ratio('.app-topbar-brand small')}
      })
      console.info('[seasonal contrast]',width,scheme,contrast)
      assert.ok(contrast.toggle!==null && contrast.toggle>=3,'actual toggle contrast: '+JSON.stringify(contrast))
      if(width<600)assert.ok(contrast.brand!==null && contrast.brand>=4.5 && contrast.subtitle!==null && contrast.subtitle>=4.5,'actual mobile brand contrast: '+JSON.stringify(contrast))
      const beamBox=await wood.boundingBox()
      assert.ok(beamBox&&beamBox.width>=topbarBox.width*.97&&beamBox.height>=topbarBox.height-1)
      const rear=normal.locator('[data-decoration-slot="'+railSlot+'"] [data-decoration-asset="'+wrapId+'"][data-decoration-plane="rear"]')
      const front=visibleRail.locator('..')
      await rear.waitFor()
      await rear.locator('img').evaluate((img:HTMLImageElement)=>img.decode())
      await visibleRail.evaluate((img:HTMLImageElement)=>img.decode())
      const rearBox=await rear.boundingBox()
      assert.ok(rearBox&&Math.abs(rearBox.x-railBox.x)<1&&Math.abs(rearBox.y-railBox.y)<1&&Math.abs(rearBox.height-railBox.height)<1,'rear and front are registered to the same axis')
      const stack=await Promise.all([rear.evaluate(el=>Number(getComputedStyle(el).zIndex)),wood.locator('..').evaluate(el=>Number(getComputedStyle(el).zIndex)),front.evaluate(el=>Number(getComputedStyle(el).zIndex))])
      assert.ok(stack[0]<stack[1]&&stack[1]<stack[2],'rear < opaque wood < face')
      assert.equal(await front.getAttribute('data-decoration-repeat'),null)
      assert.equal(await front.evaluate(el=>getComputedStyle(el).pointerEvents),'none')
      assert.equal(await normal.locator('[data-decoration-asset="christmas-v3-fir"],[data-decoration-asset="christmas-v5-desktop"]').count(),0,'no straight rail or front-only repeated waves')
      const clip={x:Math.floor(railBox.x),y:0,width:Math.floor(railBox.width),height:Math.ceil(railBox.y+railBox.height)}
      const opts={clip,style:'[data-decoration-snow]{visibility:hidden}',animations:'disabled' as const}
      const composed=await normal.screenshot(opts)
      await rear.evaluate((el:HTMLElement)=>el.style.visibility='hidden')
      const withoutRear=await normal.screenshot(opts)
      await rear.evaluate((el:HTMLElement)=>el.style.removeProperty('visibility'))
      const pixels=await Promise.all([composed,withoutRear].map(buf=>sharp(buf).ensureAlpha().raw().toBuffer({resolveWithObject:true})))
      let faceDelta=0,edgeDelta=0
      for(let y=0;y<pixels[0].info.height;y++)for(let x=0;x<pixels[0].info.width;x++){
        const i=(y*pixels[0].info.width+x)*4
        if(Math.max(...[0,1,2].map(channel=>Math.abs(pixels[0].data[i+channel]-pixels[1].data[i+channel])))<12)continue
        if(y>=beamBox.y+7&&y<beamBox.y+beamBox.height-5)faceDelta++
        else edgeDelta++
      }
      console.info('[seasonal depth]',{width,faceDelta,edgeDelta})
      assert.ok(faceDelta<=2&&edgeDelta>=6,'actual rear pixels disappear behind the opaque wood and re-emerge only at its edge: '+JSON.stringify({width,faceDelta,edgeDelta}))
      if(width>=600){
        const second=normal.locator('[data-decoration-slot="desktop-topbar"] [data-decoration-asset="christmas-v7-desktop-b-face"][data-decoration-plane="face"]')
        const secondBox=await second.boundingBox()
        assert.ok(secondBox&&secondBox.x>=railBox.x+railBox.width+60,'two deliberate separated wraps, not densely repeated front waves')
        const searchInput=normal.locator('.app-topbar-search input')
        await searchInput.click()
        await searchInput.fill('冬日')
        assert.equal(await searchInput.inputValue(),'冬日')
        await searchInput.fill('')
        await searchInput.blur()
        const home=await open(clientB,'/community?legacy')
        await home.setViewportSize({width:1920,height:900})
        await home.locator('.app-topbar-home.app-topbar-inverse').waitFor()
        await home.locator('.community-hero').waitFor()
        await home.locator(beam).waitFor()
        const homeSearch=home.locator('.app-topbar-search input')
        await homeSearch.click()
        assert.equal(await homeSearch.evaluate(el=>document.activeElement===el),true)
        await homeSearch.blur()
        assert.equal(await home.locator('.app-topbar-theme-toggle button').isVisible(),false,'desktop home keeps its original sidebar-only toggle')
        await home.locator('.app-sidebar').getByRole('button',{name:'切换到深夜主题'}).click()
        assert.equal(await home.locator('html').getAttribute('data-theme'),'midnight')
        await home.locator('.app-sidebar').getByRole('button',{name:'切换到日间主题'}).click()
        assert.equal(await home.locator('html').getAttribute('data-theme'),'day')
        if(artDir)await home.screenshot({path:join(artDir,'seasonal-1920-home-with-hero.png')})
        await home.close()
      } else {
        assert.ok(railBox.width>=90 && railBox.width<topbarBox.width*.45,'one sculpted mobile wrap, not an edge-to-edge decal')
        const hitTargets=await normal.evaluate(()=>Array.from(document.querySelectorAll('.app-topbar-brand,.app-topbar-actions button')).filter(el=>el.getClientRects().length>0).map(el=>{
          const r=el.getBoundingClientRect()
          const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
          return target===el || (target!==null && el.contains(target))
        }))
        assert.ok(hitTargets.length>=2 && hitTargets.every(Boolean),'brand and all visible actions remain primary hit targets with the garland')
        const nav=await normal.locator('[data-mobile-main-nav]').boundingBox()
        const bottom=normal.locator('[data-decoration-asset="christmas-v3-bottom"]').first()
        const bottomBox=await bottom.boundingBox()
        assert.ok(nav && bottomBox && bottomBox.width>=nav.width*.97 && bottomBox.height>=14)
        const bottomPaint=await bottom.evaluate(el=>({image:getComputedStyle(el).backgroundImage,mask:getComputedStyle(el).maskImage}))
        assert.match(bottomPaint.image,/ecfc-christmas-v3-bottom-fir-tile/)
        assert.match(bottomPaint.mask,/transparent|rgba/)
      }
      assert.equal(await normal.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true)
      assert.equal(personalCalls,0,'public refresh never requests a personal preference')
      if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-shell.png')})
      if(width<600){
        await normal.getByRole('button',{name:'E院中心',exact:true}).click()
        const dialog=normal.getByRole('dialog',{name:'E院中心'})
        await dialog.waitFor()
        const accent=dialog.locator('[data-decoration-slot="ecenter"] img')
        const close=dialog.getByRole('button',{name:'关闭 E院中心'})
        assert.equal(await accent.count(),1)
        const safe=(await accent.boundingBox())!,controls=(await close.boundingBox())!
        const edit=(await dialog.getByRole('button',{name:'编辑',exact:true}).boundingBox())!
        assert.ok(safe.x+safe.width<Math.min(edit.x,controls.x),'garland must not overlap close/edit controls')
        if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-center.png')})
        await close.click()
      }
      const protectedPage=await open(clientB,'/community?classic')
      await protectedPage.locator('.qa-forum').getByRole('heading',{name:'私家E院'}).waitFor()
      assert.equal(await protectedPage.locator(artwork).count(),0,'advance opt-out persists')
      if(artDir)await admin.screenshot({path:join(artDir,'seasonal-'+width+'-simple-admin.png')})
      await admin.getByRole('button',{name:'高级设置'}).click()
      await admin.getByRole('button',{name:'圣诞主题模板'}).click()
      await admin.getByLabel('透明度',{exact:true}).last().fill('0.95')
      assert.equal(await admin.getByLabel('透明度',{exact:true}).last().evaluate((el:HTMLInputElement)=>el.validity.stepMismatch),false)
      await admin.getByRole('button',{name:'保存配置'}).click()
      await admin.getByText('已保存配置').waitFor()
      assert.equal(saves,1,'actual native validated form reached the save API')
      admin.once('dialog', dialog=>dialog.accept())
      await admin.getByRole('button',{name:'应用新版圣诞素材'}).click()
      await admin.getByText('新版圣诞素材已应用').waitFor()
      assert.equal(imports,1)
      if(artDir)await admin.screenshot({path:join(artDir,'seasonal-'+width+'-actual-admin.png')})
      if(width<600){
        // On loss of connectivity after an authoritative boundary, hide expired art locally.
        establishedBoundary=new Date(Date.now()+2200).toISOString()
        await normal.bringToFront()
        await normal.evaluate(()=>window.dispatchEvent(new Event('focus')))
        await normal.waitForTimeout(450)
        failPublic=true
        await visibleRail.waitFor({state:'detached'})
        failPublic=false
      }
      await admin.getByRole('button',{name:'收起高级设置'}).click()
      await admin.getByRole('button',{name:'关闭全站装扮'}).click()
      await admin.getByText('当前：经典外观').waitFor()
      await guest.locator(guestArtwork).waitFor({state:'detached'})
      assert.equal(updates,2)
      assert.ok(publicCalls>=2 && publicCalls<20,'bounded one-shot admin/visibility reconciliation')
      assert.deepEqual(errors,[])
      await browserA.close(); await clientB.close()
    } finally { await browser.close() }
  }
})
