import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const source = `
import { createRoot } from 'react-dom/client'
import { Sidebar } from './components/layout/Sidebar'
import { Topbar } from './components/layout/Topbar'
import { MobileNavigation } from './components/layout/MobileNavigation'
import { mergeEcenterFeatureSettings } from './lib/ecenter-features'
import { webAccountDocumentDraftGuard } from './lib/web-account-draft-guard'
const user = {id:'fixture',uid:1234,nickname:'Test',avatarUrl:null,equippedBadges:[],equippedBadge:null}
const growth = {level:1,levelName:'Test',experience:0,nextRequiredExp:100,progressPercent:0}
const ecenterFeatures = mergeEcenterFeatureSettings()
const webAccountSettingsEnabled = !new URLSearchParams(location.search).has('disabled')
const common = {canAccessAdmin:false,webAccountSettingsEnabled}
const draft = new URLSearchParams(location.search).get('draft')
if(draft){
  let status=draft==='busy'?'busy':'unsaved'
  webAccountDocumentDraftGuard.add({ownerId:user.id,status:()=>status,save:async()=>{if(draft==='fail')return false;sessionStorage.setItem('fixture-saved','yes');status='clean';return true},discard:()=>false})
}
createRoot(document.getElementById('root')).render(<div className="app-shell">
  <Sidebar {...common} user={user} growth={growth} logoUrl={null} ecenterFeatures={ecenterFeatures} unreadCount={0}/>
  <div className="app-main-area"><Topbar {...common} user={user} logoUrl={null}/><main className="app-page-content">Fixture</main></div>
  <MobileNavigation ownerId={user.id} {...common} ecenterFeatures={ecenterFeatures} unreadCount={0}/>
</div>)
`

test('shared Web navigation opens the existing account manager, including home E-center and desktop sidebar', {skip:process.env.WEB_ACCOUNT_NAV_QA!=='1',timeout:120000},async()=>{
  const [css,bundle] = await Promise.all([productionCss(),buildFixtureBundle(source)])
  for (const [engine,width] of [[chromium,360],[chromium,430],[webkit,390],[chromium,1280]] as const) {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({viewport:{width,height:844},hasTouch:width<768})
      await page.route('https://account-nav.fixture/**',route=>{
        const url=new URL(route.request().url())
        if(url.pathname==='/settings/accounts') return route.fulfill({contentType:'text/html',body:'<main>Existing account manager</main>'})
        return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>'+css+'\n'+bundle.css+'</style></head><body><div id=root></div></body></html>'})
      })
      async function open(path:string){
        await page.goto('https://account-nav.fixture'+path)
        await page.addScriptTag({content:bundle.js})
        await page.locator('.app-shell').waitFor()
      }
      async function opened(){
        await page.waitForURL('https://account-nav.fixture/settings/accounts')
        assert.match(await page.locator('main').innerText(),/Existing account manager/)
      }
      if(width<768){
        await open('/community')
        await page.locator('.mobile-center-button').click()
        const switcher=page.locator('.mobile-center-header-actions').getByRole('button',{name:'切换账号'})
        const rect=await switcher.boundingBox()
        assert.ok(rect&&rect.x>=0&&rect.x+rect.width<=width&&rect.width>=44)
        await switcher.click()
        await opened()
        await page.goBack()
        assert.equal(new URL(page.url()).pathname,'/community','center sheet history is consumed before navigating')
        await open('/friends')
        await page.locator('.app-topbar-user-trigger').click()
        await page.locator('.app-topbar-menu a[href="/settings/accounts"]').click()
        await opened()
        await open('/community?disabled')
        await page.locator('.mobile-center-button').click()
        assert.equal(await page.getByRole('button',{name:'切换账号'}).count(),0)
        await open('/friends?disabled')
        await page.locator('.app-topbar-user-trigger').click()
        assert.equal(await page.locator('.app-topbar-menu a[href="/settings/accounts"]').count(),0)
      }else{
        await open('/friends')
        await page.locator('.sidebar-actions a[href="/settings/accounts"]').click()
        await opened()
        await open('/friends?draft=save')
        await page.locator('.sidebar-actions a[href="/settings/accounts"]').click()
        await opened()
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('fixture-saved')),'yes')
        await open('/friends?draft=fail')
        const alert=page.waitForEvent('dialog').then(async dialog=>{assert.match(dialog.message(),/保存草稿/);await dialog.dismiss()})
        await page.locator('.sidebar-actions a[href="/settings/accounts"]').click()
        await alert
        assert.equal(new URL(page.url()).search,'?draft=fail')
        await open('/friends')
        await page.locator('.sidebar-user-row').click()
        await page.locator('.sidebar-user-menu a[href="/settings/accounts"]').click()
        await opened()
        await open('/friends?disabled')
        await page.locator('.sidebar-user-row').click()
        assert.equal(await page.locator('.app-sidebar a[href="/settings/accounts"]').count(),0)
      }
      console.info(engine.name(),width,'PASS')
    } finally { await browser.close() }
  }
})
