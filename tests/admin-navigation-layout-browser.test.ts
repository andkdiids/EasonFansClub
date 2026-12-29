import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildFixtureBundle,productionCss,serveShell } from './fixtures/post-detail-harness'
import { visibleAdminNavigation } from '../lib/admin-navigation'
import type { AdminPermissionKey } from '../lib/admin-permission-config'

const enabled=process.env.ADMIN_NAVIGATION_LAYOUT_QA==='1'
const output=process.env.ADMIN_NAVIGATION_LAYOUT_EVIDENCE
const all=visibleAdminNavigation(new Set(),true,true)
const review=visibleAdminNavigation(new Set<AdminPermissionKey>(['voice_review','avatar_frame_manage']),false,true)
const entry=`
import {createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {AdminHomeSurface} from './components/AdminHomeSurface'
createRoot(document.getElementById('root')).render(createElement(AdminHomeSurface,{groups:location.search.includes('review')?${JSON.stringify(review)}:${JSON.stringify(all)}}))
`
test('searchable admin navigation groups keep sensitive links scoped and layout compact', {skip:!enabled,timeout:120000},async()=>{
  const [bundle,css]=await Promise.all([buildFixtureBundle(entry),productionCss()])
  if(output)await mkdir(output,{recursive:true})
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const width of [320,390,1280])for(const theme of ['day','midnight']){
        const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width<768})
        try{
          await serveShell(ctx,css+'\n'+bundle.css)
          const page=await ctx.newPage()
          await page.goto('http://post-qa.test/')
          await page.evaluate(t=>document.documentElement.dataset.theme=t,theme)
          await page.addScriptTag({content:bundle.js})
          const search=page.getByLabel('搜索后台功能')
          await search.waitFor()
          assert.equal(await page.locator('details').count(),13)
          assert.equal(await page.locator('details[open]').count(),0)
          assert.equal(await page.getByText('敏感管理',{exact:true}).count(),0)
          assert.equal(await page.locator('details summary p, details nav small').count(),0)
          const closedStyle=await page.locator('details summary').first().evaluate(el=>getComputedStyle(el).boxShadow)
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
          await page.getByText('审核管理',{exact:true}).click()
          assert.equal(await page.getByRole('link',{name:/語音舉報審核/}).count(),1)
          assert.notEqual(await page.locator('details[open] summary').first().evaluate(el=>getComputedStyle(el).boxShadow),closedStyle)
          if(output)await page.screenshot({path:join(output,engine.name()+'-'+width+'-'+theme+'-expanded.png'),fullPage:true})
          await search.fill('全站挂号费')
          assert.equal(await page.getByRole('link',{name:/全站挂号费发放/}).count(),1)
          assert.equal(await page.getByRole('link',{name:/語音舉報審核/}).count(),0)
          await search.fill('不存在的页面')
          assert.equal(await page.getByText('没有找到符合条件的功能。').count(),1)
          await search.fill('')
          if(output)await page.screenshot({path:join(output,engine.name()+'-'+width+'-'+theme+'.png'),fullPage:true})
          await page.goto('http://post-qa.test/')
          await page.evaluate(()=>history.replaceState(null,'','/?review'))
          await page.addScriptTag({content:bundle.js})
          await page.getByLabel('搜索后台功能').waitFor()
          await page.getByText('审核管理',{exact:true}).click()
          assert.equal(await page.getByRole('link',{name:/語音舉報審核/}).count(),1)
          assert.equal(await page.getByRole('link',{name:/头像框管理/}).count(),1)
          for(const href of ['/admin/users','/admin/checkin-makeup','/admin/global-points-grants','/admin/voice-comments'])assert.equal(await page.locator('a[href="'+href+'"]').count(),0)
        }finally{await ctx.close()}
      }
    }finally{await browser.close()}
  }
})
