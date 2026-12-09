import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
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
