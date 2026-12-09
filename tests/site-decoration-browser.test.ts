import assert from 'node:assert/strict'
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
import { Sidebar } from './components/layout/Sidebar'
import { MobileNavigation } from './components/layout/MobileNavigation'
import { DecorationProvider } from './components/decorations/DecorationProvider'
import { DecorationSlot } from './components/decorations/DecorationSlot'
import { DecorationSnow } from './components/decorations/DecorationSnow'
import { DecorationAdmin } from './components/decorations/DecorationAdmin'
const user={ id:'seasonal-demo', nickname:'示例账户',uid:1,avatarUrl:null,equippedBadges:[] }
const growth={ level:1,levelName:'观察期',experience:0,levelRequiredExperience:100,remainingExperience:100,nextLevelRequiredExperience:100, nextLevelName:'好转期' }
const features=[{featureKey:'daily-prescription',href:'/games/daily-prescription',label:'每日处方',icon:'calendar',showInCenter:true}]
function Screen(){
  const admin=usePathname()==='/admin/decoration'
  return <><DecorationSnow />{admin ? <DecorationAdmin initial={window.__admin}/> : window.__guest ?
    <main className="sd-anchor" style={{minHeight:640}}><DecorationSlot name="home"/><h1>访客页面</h1></main> :
    <div className="app-shell">
      <Sidebar user={user} growth={growth} logoUrl={null} unreadCount={0} canAccessAdmin={false} ecenterFeatures={features}/>
      <div className="app-main-area"><Topbar user={user} logoUrl={null} canAccessAdmin={false}/>
        <div className="app-page-content"><main className="sd-anchor" style={{minHeight:420,background:"var(--surface-subtle)",padding:24}}><DecorationSlot name="home"/><h1>私家E院</h1><p>全站节日装扮预览</p></main></div>
      </div>
      <MobileNavigation unreadCount={0} canAccessAdmin={false} ecenterFeatures={features}/>
    </div>}</>
}
createRoot(document.getElementById("root")).render(<DecorationProvider initial={window.__initial} sitewide viewerId={window.__guest?null:user.id} personalPreference={window.__personal}><Screen /></DecorationProvider>)
`

test('actual chrome and admin: activate once for a logged-out tab and a different open client, scope controls and artwork',{skip:process.env.HOLIDAY_QA!=='1',timeout:180_000},async()=>{
  const bundle=await buildFixtureBundle(shellSource,new Map([[resolve('tests/fixtures/next-navigation-stub.ts'),nav]]))
  const stylesheet=(await productionCss())+'\n'+await readFile('app/site-decoration.css','utf8')
  const artDir=process.env.ECFC_QA_EVIDENCE
  const pack={...christmasDecorationDraft(new Date(Date.now()-60_000)),endsAt:new Date(Date.now()+3_600_000).toISOString(),status:'PUBLISHED' as const,revision:2}
  const active=toPublicDecorationPack(pack)
  const assets=Object.entries(builtinDecorationAssets).map(([id,url])=>({id,url}))
  for(const [engine,width,scheme] of [[chromium,1440,'day'],[webkit,390,'midnight'],[chromium,320,'day']] as const){
    const browser=await engine.launch()
    try {
      let live=false, revision=0, updates=0, imports=0, publicCalls=0, personalCalls=0, establishedBoundary:string|null=null, failPublic=false
      const errors:string[]=[]
      const fixtureState=()=>({pack:active,assets,settings:{packs:[pack],assets,runtime:{revision,defaultPackId:live?pack.id:null}}})
      const snapshot=()=>({preference:{mode:'AUTO',snow:true,lights:true,nav:true,density:'STANDARD'},activePack:live?active:null,availablePacks:[],assets:live?assets:[],nextBoundaryAt:establishedBoundary})
      const createContext=async()=>{
        const c=await browser.newContext({viewport:{width,height:850}})
        await c.route('http://holiday-site.test/**',async route=>{
          const url=new URL(route.request().url())
          if(url.pathname==='/api/site-decoration'){ publicCalls++;return failPublic?route.fulfill({status:503,json:{}}):route.fulfill({json:snapshot()}) }
          if(url.pathname==='/api/profile/decoration'){ personalCalls++;return route.fulfill({status:401,json:{}}) }
          if(url.pathname==='/api/admin/decoration'){
            if(route.request().method()==='GET')return route.fulfill({json:fixtureState().settings})
            const body=route.request().postDataJSON()
            if(body.action==='APPLY_CHRISTMAS_ART'){imports++;return route.fulfill({json:{id:pack.id}})}
            if(body.action!=='SET_DEFAULT'||body.revision!==revision)return route.fulfill({status:409,json:{}})
            live=body.id===pack.id;updates++;revision++;return route.fulfill({json:{id:body.id}})
          }
          if(url.pathname.startsWith('/decorations/christmas/'))return route.fulfill({contentType:'image/svg+xml',body:await readFile('public'+url.pathname,'utf8')})
          if(!route.request().isNavigationRequest())return route.fulfill({status:404,body:''})
          const guest=url.searchParams.has('guest')
          const mode=url.searchParams.has('classic')?'CLASSIC':url.searchParams.has('legacy')?'PACK':'AUTO'
          const props='window.__guest='+guest+';window.__initial='+JSON.stringify(snapshot())+';window.__admin='+JSON.stringify(fixtureState().settings)+';window.__personal='+JSON.stringify({mode,packId:'another-personal-pack',selectedAt:pack.startsAt,snow:true,lights:true,nav:true,density:'STANDARD'})+';'
          return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+scheme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+stylesheet+'</style></head><body><div id="root"></div><script>'+props+bundle.js+'</script></body></html>'})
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
      const artwork='[data-decoration-asset="christmas-v2-hero"] img'
      await normal.getByRole('heading',{name:'私家E院'}).waitFor()
      await guest.getByRole('heading',{name:'访客页面'}).waitFor()
      assert.equal(await normal.locator(artwork).count(),0)
      if(artDir)await normal.screenshot({path:join(artDir,'seasonal-'+width+'-actual-before.png')})
      await admin.getByRole('combobox',{name:'全站主题'}).selectOption(pack.id)
      assert.equal(updates,0,'choosing in the form does not publish')
      await admin.getByRole('button',{name:'应用到全站'}).click()
      await admin.getByText('当前生效：'+pack.name).waitFor()
      assert.equal(updates,1)
      await guest.locator(artwork).waitFor()
      assert.equal(await guest.locator('[data-decoration-snow="live"]').count(),1)
      await normal.bringToFront()
      await normal.evaluate(()=>window.dispatchEvent(new Event('focus')))
      await normal.locator(artwork).waitFor()
      assert.equal(await normal.locator('[data-decoration-snow="live"]').count(),1)
      const slot=width<600?'mobile-logo':'desktop-logo'
      const hat=normal.locator('[data-decoration-slot="'+slot+'"] [data-decoration-asset="christmas-v2-cap"] img')
      await hat.waitFor()
      assert.equal(await hat.evaluate((img:HTMLImageElement)=>img.naturalWidth>0 && getComputedStyle(img).pointerEvents==='none'),true)
      const rail=normal.locator('[data-decoration-slot="'+(width<600?'mobile-topbar':'desktop-topbar')+'"] [data-decoration-asset="christmas-v2-nav"] img')
      await rail.waitFor()
      const hatBox=(await hat.boundingBox())!,railBox=(await rail.boundingBox())!
      assert.ok(hatBox.width>=20 && railBox.width>=120 && railBox.height>=12 && railBox.y>=0)
      if(width>=600){
        const search=await normal.locator('.app-topbar-search').boundingBox()
        const tail=await normal.locator('[data-decoration-slot="desktop-topbar"] [data-decoration-asset="christmas-v2-tail"] img').boundingBox()
        const actions=await normal.locator('.app-topbar-actions').boundingBox()
        assert.ok(search && railBox.x+railBox.width<=search.x,'desktop primary festive art stays left of search')
        assert.ok(search && tail && actions && tail.x>=search.x+search.width && tail.x+tail.width<=actions.x,
          'desktop continuation fills the right gap without crossing search or controls')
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
      await protectedPage.getByRole('heading',{name:'私家E院'}).waitFor()
      assert.equal(await protectedPage.locator(artwork).count(),0,'advance opt-out persists')
      await admin.getByRole('button',{name:'圣诞主题模板'}).click()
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
        await normal.locator(artwork).waitFor({state:'detached'})
        failPublic=false
      }
      await admin.getByRole('button',{name:'关闭全站装扮'}).click()
      await admin.getByText('当前：经典外观').waitFor()
      await guest.locator(artwork).waitFor({state:'detached'})
      assert.equal(updates,2)
      assert.ok(publicCalls>=2 && publicCalls<20,'bounded one-shot admin/visibility reconciliation')
      assert.deepEqual(errors,[])
      await browserA.close(); await clientB.close()
    } finally { await browser.close() }
  }
})
