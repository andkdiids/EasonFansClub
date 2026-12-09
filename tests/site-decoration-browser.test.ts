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
import { FriendDock } from './components/FriendDock'
import { Sidebar } from './components/layout/Sidebar'
import { MobileNavigation } from './components/layout/MobileNavigation'
import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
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
  return <><OverlayScrollBoundaries /><DecorationSnow />{admin ? <DecorationAdmin initial={window.__admin}/> : window.__guest ?
    <main className="sd-anchor" style={{minHeight:640}}><DecorationSlot name="home"/><h1>访客页面</h1></main> :
    <div className="app-shell">
      <Sidebar user={user} growth={growth} logoUrl="/qa-round-logo.svg" unreadCount={0} canAccessAdmin={false} ecenterFeatures={features}/>
      <div className="app-main-area"><Topbar user={user} logoUrl="/qa-round-logo.svg" canAccessAdmin={false}/>
        <div className="app-page-content">{homepage?<><HomeHero slides={[]} siteName="私家E院" buttonColor="#2075f4" styleConfig={{}} defaultTitle="私家E院" defaultSubtitle="好想唱一阕歌，叫你认清我。"/><DemoForum /></>:<DemoForum />}<div style={{height:72,position:"relative"}}><DecorationSlot name="home" /></div></div>
      </div>
      <MobileNavigation unreadCount={0} canAccessAdmin={false} ecenterFeatures={features}/><FriendDock currentUserId={user.id}/>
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
  for(const [engine,width,scheme] of [[chromium,1280,'day'],[chromium,1440,'day'],[chromium,1920,'midnight'],[webkit,390,'midnight'],[chromium,320,'day']] as const){
    const browser=await engine.launch(process.env.V9_WINDOWS_EDGE==='1'&&width===1440?{channel:'msedge'}:{})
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
          if(url.pathname==='/qa-round-logo.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#35473c" stroke="#af9b70" stroke-width="2"/><circle cx="24" cy="24" r="15" fill="#e1d4b7"/><path d="M17 15h17v4H22v4h10v4H22v4h12v4H17z" fill="#634a31"/></svg>'})
          if(url.pathname==='/api/friends/list')return route.fulfill({json:{friends:[],total:0,hasMore:false}})
          if(url.pathname==='/api/direct-conversations')return route.fulfill({json:{conversations:[]}})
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
      const wrapId=width<600?'christmas-v10-garland-mobile':'christmas-v10-garland-desktop'
      const artwork='[data-decoration-asset="'+wrapId+'"] img'
      const guestArtwork='[data-decoration-asset="christmas-v2-hero"] img'
      const railSlot=width<600?'mobile-topbar':'desktop-topbar'
      const rail=normal.locator('[data-decoration-slot="'+railSlot+'"] [data-decoration-asset="'+wrapId+'"]')
      const visibleRail=rail.locator('img').first()
      await normal.locator('.qa-forum').getByRole('heading',{name:'私家E院'}).waitFor()
      await guest.getByRole('heading',{name:'访客页面'}).waitFor()
      const dock=normal.locator('.friend-dock-panel')
      const dockOpen=normal.getByRole('button',{name:'打开活跃症窗口'})
      const dockClose=dock.getByRole('button',{name:'关闭活跃症窗口'})
      const dockTab=dock.getByRole('tab',{name:'好友',exact:true})
      const geometry=()=>dock.evaluate(el=>[el,...Array.from(el.querySelectorAll('.friend-dock-header,.friend-dock-primary-tabs,.friend-dock-body,.friend-chat-list'))].map(x=>{
        const b=x.getBoundingClientRect()
        return {x:b.x,y:b.y,w:b.width,h:b.height,cw:x.clientWidth,ch:x.clientHeight,sw:x.scrollWidth,sh:x.scrollHeight}
      }))
      await dockOpen.click(); await dockTab.click()
      await normal.waitForFunction(()=>!document.querySelector('.friend-dock-panel')?.getAnimations().some(animation=>animation.playState==='running'))
      const classicGeometry=await geometry()
      if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-dock-before.png')})
      assert.equal(await normal.locator('[data-decoration-dock-exterior]').count(),0)
      await dockClose.click(); await dock.waitFor({state:'detached'})
      assert.equal(await normal.locator(artwork).count(),0)
      assert.equal(await normal.locator('[data-decoration-asset^="christmas-v9-"]').count(),0,'classic header has no seasonal paint')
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
      const [hatBox,railBox,topbarBox]=await Promise.all([hat.boundingBox(),rail.boundingBox(),normal.locator('.app-topbar').boundingBox()])
      assert.ok(hatBox&&railBox&&topbarBox)
      const brandIcon=await normal.locator((width<600?'.app-topbar-brand':'.sidebar-brand')+' .ecfc-brand-icon').boundingBox()
      assert.ok(brandIcon && Math.abs(hatBox.x+hatBox.width*.43-brandIcon.x-brandIcon.width/2)<2 && hatBox.y>=0 && hatBox.y+hatBox.height<=brandIcon.y+12 && hatBox.width>=(width<600?30:33),'lower, larger level cap remains centered above the logo')
      assert.ok(railBox.width>=topbarBox.width*.97 && railBox.height>=30,'seasonal placement spans the actual header')
      await visibleRail.evaluate((img:HTMLImageElement)=>img.decode())
      assert.equal(await normal.locator('[data-decoration-plane]').count(),0,'no old wrap loops')
      const walnut=normal.locator('[data-decoration-slot$="-topbar"] [data-decoration-asset="christmas-v10-walnut"] img').filter({visible:true})
      const timberBox=await walnut.boundingBox()
      assert.ok(timberBox&&timberBox.width===topbarBox.width&&timberBox.height===topbarBox.height,'full-width timber reaches all edges')
      const artExtents=await visibleRail.evaluate(async(img:HTMLImageElement)=>{
        await img.decode()
        const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight
        const x=c.getContext('2d')!;x.drawImage(img,0,0);const data=x.getImageData(0,0,c.width,c.height).data
        let left=c.width,right=-1,top=c.height,bottom=-1
        for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)if(data[(y*c.width+x)*4+3]>7){
          left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)
        }
        return {left,right,top,bottom,width:c.width,height:c.height}
      })
      assert.ok(artExtents.left>=2&&artExtents.top>=2&&artExtents.right<=artExtents.width-3&&artExtents.bottom<=artExtents.height-3&&artExtents.right-artExtents.left>=artExtents.width*.9,'leaf silhouettes finish within all four art edges: '+JSON.stringify(artExtents))
      const shot=(page:typeof normal)=>page.locator('[data-decoration-snow="live"]').evaluate((el:HTMLCanvasElement)=>{
        const c=el.getContext('2d')!,data=c.getImageData(0,0,el.width,el.height).data
        let n=0,h=0
        for(let i=3;i<data.length;i+=4)if(data[i]){n++;h=(Math.imul(h,31)+i*data[i])>>>0}
        return {n,h,status:el.dataset.snowStatus}
      })
      const flakes=normal.locator('[data-decoration-snow="live"]')
      await normal.waitForFunction(()=>document.querySelector('[data-decoration-snow="live"]')?.getAttribute('data-snow-status')==='running')
      await normal.waitForTimeout(140)
      const aFrame=await shot(normal)
      await normal.waitForTimeout(180)
      const bFrame=await shot(normal)
      console.info('[seasonal snow canvas]',width,scheme,aFrame.n,bFrame.n)
      assert.ok(aFrame.n>40 && bFrame.n>40 && aFrame.h!==bFrame.h,'snow genuinely animates across both desktop and phone viewport')
      await normal.emulateMedia({reducedMotion:'reduce'})
      await normal.waitForFunction(()=>document.querySelector('[data-decoration-snow="live"]')?.getAttribute('data-snow-status')==='reduced-motion')
      assert.equal((await shot(normal)).n,0)
      assert.equal(await normal.locator('[data-decoration-glints]').filter({visible:true}).first().evaluate(el=>getComputedStyle(el).animationName),'none')
      await normal.emulateMedia({reducedMotion:'no-preference'})
      await flakes.waitFor()
      if(width>=600){
        const clearSearch=async(page:typeof normal)=>{
          const selector='[data-decoration-asset="christmas-v10-garland-desktop"]'
          const foliage=page.locator(selector)
          const search=page.locator('.app-topbar-search')
          const b=await search.boundingBox()
          assert.ok(b&&b.width>0)
          await page.waitForFunction(sel=>Array.from(document.querySelectorAll(sel+' [data-decoration-pine-section]')).filter(el=>el.getBoundingClientRect().width>0).length===2,selector)
          const sections=await foliage.locator('[data-decoration-pine-section]').evaluateAll(els=>els.map(el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,clip:getComputedStyle(el).clipPath})))
          assert.ok(sections[0].right<=b.x-6&&sections[1].left>=b.x+b.width+6&&sections.every(el=>el.clip==='none'))
          const options={clip:{x:Math.ceil(b.x)+2,y:Math.ceil(b.y)+2,width:Math.floor(b.width)-4,height:Math.floor(b.height)-4},animations:'disabled' as const,style:'.app-topbar .app-topbar-search{background:transparent!important}[data-decoration-snow]{visibility:hidden}'}
          const before=await page.screenshot(options)
          await foliage.evaluate((el:HTMLElement)=>el.style.visibility='hidden')
          const after=await page.screenshot(options)
          await foliage.evaluate((el:HTMLElement)=>el.style.removeProperty('visibility'))
          const [a,z]=await Promise.all([before,after].map(snapshot=>sharp(snapshot).raw().toBuffer()))
          assert.equal(Buffer.compare(a,z),0,'with search background removed, no actual pine/glint pixels occupy the search')
        }
        await clearSearch(normal)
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
        await home.locator(artwork).first().waitFor()
        await clearSearch(home)
        const homeSearch=home.locator('.app-topbar-search input')
        await homeSearch.click()
        assert.equal(await homeSearch.evaluate(el=>document.activeElement===el),true)
        await homeSearch.blur()
        assert.equal(await home.locator('.app-topbar-theme-toggle button').isVisible(),false,'desktop home keeps its original sidebar-only toggle')
        await home.locator('.app-sidebar').getByRole('button',{name:scheme==='midnight'?'切换到日间主题':'切换到深夜主题'}).click()
        assert.equal(await home.locator('html').getAttribute('data-theme'),scheme==='midnight'?'day':'midnight')
        await home.locator('.app-sidebar').getByRole('button',{name:scheme==='midnight'?'切换到深夜主题':'切换到日间主题'}).click()
        assert.equal(await home.locator('html').getAttribute('data-theme'),scheme)
        if(artDir && width===1440)await home.screenshot({path:join(artDir,'seasonal-1920-home-with-hero.png')})
        await home.close()
      } else {
        const hitTargets=await normal.evaluate(()=>Array.from(document.querySelectorAll('.app-topbar-brand,.app-topbar-actions button')).filter(el=>el.getClientRects().length>0).map(el=>{
          const r=el.getBoundingClientRect()
          const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
          return target===el || (target!==null && el.contains(target))
        }))
        assert.ok(hitTargets.length>=2 && hitTargets.every(Boolean),'brand and all visible actions remain primary hit targets with the garland')
        const nav=await normal.locator('[data-mobile-main-nav]').boundingBox()
        const floor=normal.locator('[data-decoration-asset="christmas-v9-snow"]').first()
        const floorBox=await floor.boundingBox()
        assert.ok(nav && floorBox && floorBox.width>=nav.width*.97 && Math.abs(floorBox.y+floorBox.height-nav.y-nav.height)<2)
        assert.equal(await normal.locator('[data-decoration-asset="christmas-v3-bottom"]').count(),0)
        const glyphs=await normal.locator('[data-mobile-main-nav] :is(a>svg,.mobile-center-icon>svg)').evaluateAll(items=>items.map(el=>getComputedStyle(el).backgroundImage))
        assert.equal(glyphs.filter(value=>value.includes('christmas-v9-nav-')).length,5,'around the original five nav click targets')
      }
      assert.equal(await normal.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true)
      assert.equal(personalCalls,0,'public refresh never requests a personal preference')
      if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-shell.png')})
      if(width<600){
        await normal.getByRole('button',{name:'E院中心',exact:true}).click()
        const dialog=normal.getByRole('dialog',{name:'E院中心'})
        await dialog.waitFor()
        await normal.waitForFunction(()=>document.documentElement.hasAttribute('data-app-scroll-lock'))
        const pageY=await normal.evaluate(()=>window.scrollY)
        const accent=dialog.locator('[data-decoration-slot="ecenter"] img')
        const close=dialog.getByRole('button',{name:'关闭 E院中心'})
        assert.equal(await accent.count(),1)
        const safe=(await accent.boundingBox())!,controls=(await close.boundingBox())!
        const edit=(await dialog.getByRole('button',{name:'编辑',exact:true}).boundingBox())!
        assert.ok(safe.x+safe.width<Math.min(edit.x,controls.x),'garland must not overlap close/edit controls')
        if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-center.png')})
        await normal.mouse.move(controls.x+controls.width/2,controls.y+controls.height/2)
        await normal.mouse.wheel(0,360)
        assert.equal(await normal.evaluate(()=>window.scrollY),pageY)
        await close.click()
        await normal.waitForFunction(()=>!document.documentElement.hasAttribute('data-app-scroll-lock'))
      }
      await dockOpen.click(); await dockTab.click()
      await normal.waitForFunction(()=>!document.querySelector('.friend-dock-panel')?.getAnimations().some(animation=>animation.playState==='running'))
      await normal.locator('[data-decoration-outer-edge="top"]').waitFor()
      const decoratedGeometry=await geometry()
      assert.deepEqual(decoratedGeometry,classicGeometry,'opening a theme must not change panel/content/scrollbox geometry')
      const exterior=await normal.locator('[data-decoration-dock-exterior]').evaluate(el=>{
        const panel=el.parentElement?.querySelector('.friend-dock-panel')
        if(!panel)return null
        const protectedRects=Array.from(panel.querySelectorAll('.friend-dock-title,.friend-dock-header a,.friend-dock-header button,.friend-dock-tabs,.friend-dock-body'),node=>node.getBoundingClientRect())
        const panelBox=panel.getBoundingClientRect()
        const edges=Array.from(el.querySelectorAll('[data-decoration-dock-wing]')).map(child=>{
          const edge=child.getBoundingClientRect()
          const crossing=edge.top<panelBox.top && edge.bottom>panelBox.top && edge.bottom<=panelBox.top+11.01
          const obstructs=protectedRects.some(box=>box.width>0&&box.height>0&&edge.right>box.left&&edge.left<box.right&&edge.bottom>box.top&&edge.top<box.bottom)
          return {key:child.getAttribute('data-decoration-dock-wing'),x:edge.left,y:edge.top,width:edge.width,height:edge.height,boundary:panelBox.top,crossing,obstructs,pointer:getComputedStyle(child).pointerEvents,line:getComputedStyle(child,'::after').content}
        })
        return {edges,pointer:getComputedStyle(el).pointerEvents}
      })
      assert.ok(exterior&&exterior.pointer==='none'&&exterior.edges.length===2&&exterior.edges.map(e=>e.key).join(',')==='left,right')
      assert.ok(exterior.edges.every(e=>e.crossing&&!e.obstructs&&e.pointer==='none'&&e.line==='none'),'sprigs straddle original upper edge only: '+JSON.stringify(exterior))
      assert.equal(await normal.locator('[data-decoration-outer-edge="top"]').count(),1)
      for(const wing of exterior.edges){
        const panel=decoratedGeometry[0]
        assert.ok(Math.abs(wing.key==='left'?wing.x-panel.x:wing.x+wing.width-panel.x-panel.w)<.1,'wing anchors to its true panel corner')
        assert.ok(wing.width/wing.height>=3.1,'wing keeps wider foliage with no extra vertical intrusion')
        assert.match(await normal.locator('[data-decoration-dock-wing='+wing.key+']').evaluate(el=>getComputedStyle(el).backgroundImage),new RegExp('christmas-v16-dock-pine-'+wing.key))
        const {data,info}=await sharp(join(process.cwd(),'public','decorations','christmas','ecfc-christmas-v16-dock-pine-'+wing.key+'.svg')).resize(Math.round(wing.width*4),Math.round(wing.height*4),{fit:'fill'}).ensureAlpha().raw().toBuffer({resolveWithObject:true})
        let inner=0,outer=0,edgeAlpha=0
        for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++){
          const alpha=data[(y*info.width+x)*4+3]
          if(x===0||x===info.width-1||y===0||y===info.height-1)edgeAlpha+=alpha
          if(wing.y+(y+.5)/info.height*wing.height>=wing.boundary)inner+=alpha;else outer+=alpha
        }
        assert.equal(edgeAlpha,0,'top, bottom, left and right SVG boundaries must not crop any painted needle: '+wing.key)
        assert.equal(await normal.locator('[data-decoration-dock-wing='+wing.key+']').evaluate(el=>getComputedStyle(el).overflow),'visible')
        // Compare actual visible occupied area against the previously narrow V14 box with the same control clearance.
        const oldAlphaMedian=wing.key==='left'?.355:.351
        const oldHeight=Math.min(22,(wing.y+wing.height-wing.boundary)/(1-oldAlphaMedian))
        const oldWidth=Math.min(70,panel.w*.30)*oldHeight/22
        const prior=await sharp(join(process.cwd(),'public','decorations','christmas','ecfc-christmas-v11-trim-'+wing.key+'.svg')).resize(Math.round(oldWidth*4),Math.round(oldHeight*4),{fit:'fill'}).ensureAlpha().raw().toBuffer()
        let priorAlpha=0
        for(let i=3;i<prior.length;i+=4)priorAlpha+=prior[i]
        assert.ok(inner+outer>priorAlpha*1.25,'larger actual visible pine area than the former narrow trimmed sprite')
        const insideShare=inner/(inner+outer)
        assert.ok(insideShare>=.35&&insideShare<=.65,'visible alpha should split across the border: '+JSON.stringify({width,side:wing.key,insideShare}))
      }
      const titleCluster=normal.locator('[data-decoration-dock-greeting]')
      const greeting=await titleCluster.boundingBox()
      const greetingText=titleCluster.locator('b'), greetingTextBox=await greetingText.boundingBox()
      const panel=decoratedGeometry[0]
      assert.ok(greeting&&greetingTextBox&&greeting.y>=panel.y-14&&greeting.y+greeting.height<=panel.y+8,'lowered greeting uses only the safe upper strip')
      assert.equal(await greetingText.evaluate(el=>getComputedStyle(el).fontWeight),'700')
      assert.ok(Math.abs(greeting.x+greeting.width/2-panel.x-panel.w/2)<.1)
      const drifts=normal.locator('[data-decoration-dock-drift]'),panelBottom=panel.y+panel.h
      assert.equal(await normal.locator('[data-decoration-dock-base]').count(),0,'obsolete full shelf is not mounted')
      assert.equal(await drifts.count(),2)
      const driftBoxes=await Promise.all((['left','right'] as const).map(side=>normal.locator('[data-decoration-dock-drift='+side+']').boundingBox()))
      assert.ok(driftBoxes[0]&&driftBoxes[1])
      const [leftSnow,rightSnow]=driftBoxes
      assert.ok(leftSnow.x+leftSnow.width<panel.x+panel.w*.35&&rightSnow.x>panel.x+panel.w*.63,JSON.stringify({width,panel,leftSnow,rightSnow,styles:await drifts.evaluateAll(els=>els.map(el=>el.getAttribute('style')))}))
      assert.ok(leftSnow.width<rightSnow.width&&leftSnow.height<rightSnow.height,'snowdrifts are asymmetrically sized, not one rail')
      assert.ok(width<768?rightSnow.height>=9.7&&rightSnow.height<=10.1:rightSnow.height>=12.7&&rightSnow.height<=13.1,'snow lies against the edge without becoming a shelf')
      const house=normal.locator('[data-decoration-dock-cottage]'),cottage=await house.boundingBox()
      assert.ok(cottage&&cottage.x>rightSnow.x&&cottage.x+cottage.width<rightSnow.x+rightSnow.width)
      assert.ok(cottage&&cottage.y<rightSnow.y&&cottage.y+cottage.height>rightSnow.y&&cottage.height<=29)
      assert.equal(await house.evaluate(el=>getComputedStyle(el).pointerEvents),'none')
      for(const box of [leftSnow,rightSnow])assert.ok(Math.abs(box.y+box.height-panelBottom)<.2)
      const tree=normal.locator('[data-decoration-dock-tree]'),treeBox=await tree.boundingBox()
      assert.ok(treeBox&&treeBox.x>leftSnow.x&&treeBox.x+treeBox.width<leftSnow.x+leftSnow.width)
      assert.ok(treeBox&&treeBox.y<leftSnow.y&&treeBox.y+treeBox.height>leftSnow.y&&treeBox.height<=30)
      assert.equal(await tree.evaluate(el=>getComputedStyle(el).pointerEvents),'none')
      const snowClip={x:Math.max(0,Math.floor(panel.x)-2),y:Math.floor(panelBottom)-11,width:Math.min(normal.viewportSize()!.width,Math.ceil(panel.x+panel.w)+2)-Math.max(0,Math.floor(panel.x)-2),height:14}
      const snowShot=(hide:boolean)=>normal.screenshot({clip:snowClip,style:'[data-decoration-snow]{visibility:hidden}'+(hide?'[data-decoration-dock-drift]{visibility:hidden}':'')})
      const snowWith=await snowShot(false),snowWithout=await snowShot(true)
      const [painted,bare]=await Promise.all([snowWith,snowWithout].map(png=>sharp(png).raw().toBuffer({resolveWithObject:true})))
      const counts=[0,0], bottomDepth=[Infinity,Infinity]
      for(let y=0;y<painted.info.height;y++)for(let x=0;x<painted.info.width;x++){
        const i=(y*painted.info.width+x)*painted.info.channels
        if([0,1,2].every(c=>Math.abs(painted.data[i+c]-bare.data[i+c])<=7))continue
        const px=snowClip.x+(x+.5)*snowClip.width/painted.info.width, py=snowClip.y+(y+.5)*snowClip.height/painted.info.height
        const region=[leftSnow,rightSnow].findIndex(box=>px>=box.x-1&&px<=box.x+box.width+1&&py>=box.y-1)
        assert.ok(region>=0&&py<=panelBottom+.6,JSON.stringify({width,px,py,panelBottom,region}))
        counts[region]++
        bottomDepth[region]=Math.min(bottomDepth[region],panelBottom-py)
      }
      assert.ok(counts.every(count=>count>=35)&&bottomDepth.every(depth=>depth<=1),JSON.stringify({width,counts,bottomDepth}))
      assert.deepEqual(await drifts.evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).pointerEvents)),['none','none'])
      for(const [figure,asset] of [['gingerbread','home'],['snowman','me']]){
        const icon=titleCluster.locator('[data-decoration-dock-figure='+figure+']'),box=await icon.boundingBox()
        assert.ok(box&&box.width>10&&Math.abs(box.y-greetingTextBox.y)<3)
        assert.match(await icon.evaluate(el=>getComputedStyle(el).backgroundImage),new RegExp('christmas-v9-nav-'+asset))
        assert.ok(figure==='gingerbread'?box.x+box.width<=greetingTextBox.x:box.x>=greetingTextBox.x+greetingTextBox.width,'figures flank the greeting in one center cluster')
      }
      const strand=normal.locator('[data-decoration-dock-strand]')
      const strandBox=await strand.boundingBox()
      assert.ok(strandBox&&strandBox.x+strandBox.width<=decoratedGeometry[0].x+.01,'one short strand must remain outside the left edge')
      assert.equal(await strand.evaluate(el=>getComputedStyle(el).pointerEvents),'none')
      const bulbs=strand.locator('i')
      assert.equal(await bulbs.count(),8)
      assert.ok(Math.abs(strandBox.y-decoratedGeometry[0].y)<=2,'strand starts by the actual upper-left corner')
      const cable=await sharp(join(process.cwd(),'public','decorations','christmas','ecfc-christmas-v12-left-lights.svg'),{density:288}).ensureAlpha().raw().toBuffer({resolveWithObject:true})
      const cableRows=Array.from({length:cable.info.height},(_,y)=>y).filter(y=>{
        for(let x=0;x<cable.info.width;x++)if(cable.data[(y*cable.info.width+x)*4+3]>=78)return true
        return false
      })
      const visibleCable=(cableRows.at(-1)!-cableRows[0]+1)/cable.info.height*strandBox.height
      assert.ok(visibleCable>=decoratedGeometry[0].h*.65,JSON.stringify({width,visibleCable,panelHeight:decoratedGeometry[0].h}))
      const cableClip={x:Math.floor(strandBox.x),y:Math.floor(strandBox.y),width:Math.floor(strandBox.width),height:Math.floor(strandBox.height)}
      const renderCable=(hide:boolean)=>normal.screenshot({clip:cableClip,style:'[data-decoration-snow]{visibility:hidden}[data-decoration-dock-strand] i{animation:none!important}'+(hide?'[data-decoration-dock-strand]{visibility:hidden}':'')})
      const rendered=await renderCable(false), without=await renderCable(true)
      const [a,b]=await Promise.all([rendered,without].map(png=>sharp(png).raw().toBuffer({resolveWithObject:true})))
      const paintedRows=Array.from({length:a.info.height},(_,y)=>y).filter(y=>{
        for(let x=0;x<a.info.width;x++)for(let c=0;c<3;c++){const index=(y*a.info.width+x)*a.info.channels+c;if(Math.abs(a.data[index]-b.data[index])>=9)return true}
        return false
      })
      const actualPaintedRatio=(paintedRows.at(-1)!-paintedRows[0]+1)/a.info.height*cableClip.height/decoratedGeometry[0].h
      assert.ok(actualPaintedRatio>=.65,JSON.stringify({width,actualPaintedRatio}))
      if(width===1280){
        const motion=await bulbs.evaluateAll(nodes=>nodes.map(node=>{
          const delay=getComputedStyle(node).animationDelay
          const animation=node.getAnimations()[0]
          animation.pause()
          const samples=[100,1100,2100,3100].map(time=>{animation.currentTime=time;return Number(getComputedStyle(node).opacity)})
          animation.play()
          return {delay,samples}
        }))
        assert.equal(new Set(motion.map(bulb=>bulb.delay)).size,8)
        assert.ok(motion.every(bulb=>Math.max(...bulb.samples)-Math.min(...bulb.samples)>.08))
        await normal.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
        await normal.waitForFunction(()=>[...document.querySelectorAll('[data-decoration-dock-strand] i')].every(node=>getComputedStyle(node).animationPlayState==='paused'))
        await normal.evaluate(()=>{Reflect.deleteProperty(document,'hidden');document.dispatchEvent(new Event('visibilitychange'))})
        await normal.emulateMedia({reducedMotion:'reduce'})
        assert.deepEqual(await bulbs.evaluateAll(nodes=>nodes.map(node=>node.getAnimations().length)),Array(8).fill(0))
        await normal.emulateMedia({reducedMotion:'no-preference'})
      }
      assert.equal(await greetingText.textContent(),'Merry Christmas')
      assert.equal(await dockTab.getAttribute('aria-selected'),'true')
      if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-dock.png')})
      const list=dock.locator('.friend-chat-list')
      await list.evaluate(el=>{const fixture=document.createElement('span');fixture.style.cssText='display:block;height:1200px;flex:none';fixture.setAttribute('aria-hidden','true');el.append(fixture)})
      await list.hover();await normal.mouse.wheel(0,180)
      await normal.waitForFunction(()=>Number(document.querySelector('.friend-dock-panel .friend-chat-list')?.scrollTop)>20)
      await dockClose.click();await dock.waitFor({state:'detached'})
      assert.equal(await normal.locator('[data-decoration-dock-exterior]').count(),0)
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
