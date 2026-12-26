import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const entry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { StudioGallery } from './components/studio/StudioGallery'
import { CreatorProfile } from './components/studio/CreatorProfile'
const creator = {id:'author-1',uid:1,name:'Fixture Author',avatar:null,description:'Fixture description'}
const all = Array.from({length:101}, (_,i)=>({id:'work-'+i,toolSlug:i%2?'beads':'avatar-frame',title:'Work '+i,version:1,visibility:'PUBLIC',reviewStatus:'APPROVED',createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',author:creator.name,creator}))
const params = new URLSearchParams(location.search)
const sort = params.get('sort') === 'hot' ? 'hot' : 'latest'
const tool = params.get('tool') || 'all'
let projects = all.filter(item=>tool==='all'||tool===item.toolSlug)
if(sort==='hot') projects.reverse()
const p = Math.max(1,Math.min(Number(params.get('page')||1),Math.ceil(projects.length/16)))
createRoot(document.getElementById('root')).render(location.pathname.startsWith('/artist/')?
  <CreatorProfile creator={creator} projects={all.slice(0,20)} viewerId="viewer-1"/> :
  <StudioGallery initialProjects={projects.slice((p-1)*16,p*16)} total={projects.length} page={p} sort={sort} toolSlug={tool}/>)
`

test('real gallery and creator card components: 7 pages, filter URL/back and exact lookup on desktop/mobile themes', {skip:process.env.STUDIO_GALLERY_BROWSER_QA !== '1',timeout:150_000}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  const output = process.env.STUDIO_GALLERY_QA_OUTPUT
  if(output) await mkdir(output,{recursive:true})
  for(const [engine,provider] of [['chromium',chromium],['webkit',webkit]] as const){
    const browser = await provider.launch()
    try{
      for(const width of [390,1280]){
        for(const theme of ['day','midnight']){
          const context = await browser.newContext({viewport:{width,height:850},colorScheme:theme==='day'?'light':'dark'})
          try{
            await context.route('http://studio-qa.test/**',route=>{
              const url=new URL(route.request().url())
              if(url.pathname==='/api/friends/list'){
                assert.equal(url.searchParams.get('exactUid'),'1')
                return route.fulfill({json:{viewerId:'viewer-1',results:[{id:'author-1',uid:1,nickname:'Verified Author',displayName:'Verified Author',avatarUrl:null,bio:'Public fixture bio',profile:null,isOnline:false,lastActiveAt:null,createdAt:'',level:2,levelName:'Fixture level',relationshipStatus:'NONE'}]}})
              }
              if(url.pathname==='/studio/gallery'||url.pathname==='/artist/00001'){
                return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+theme+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+bundle.css+'</style></head><body><div id="root"></div><script>'+bundle.js.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'})
              }
              return route.fulfill({status:404})
            })
            const page=await context.newPage()
            await page.goto('http://studio-qa.test/studio/gallery')
            await page.locator('.galleryCard').first().waitFor()
            assert.equal(await page.locator('.galleryCard').count(),16)
            assert.match(await page.locator('.galleryCount').innerText(),/101/)
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
            if(output) await page.screenshot({path:join(output,engine+'-'+width+'-'+theme+'-gallery.png'),fullPage:true})
            await page.getByRole('link',{name:'第 7 页'}).click()
            await page.waitForURL('**/studio/gallery?page=7')
            await page.locator('.galleryCard').first().waitFor()
            assert.equal(await page.locator('.galleryCard').count(),5)
            await page.getByRole('tab',{name:'热门'}).click()
            await page.waitForURL('**/studio/gallery?sort=hot')
            await page.getByRole('tab',{name:'拼豆图纸'}).click()
            await page.waitForURL('**/studio/gallery?sort=hot&tool=beads')
            await page.locator('.galleryCard').first().waitFor()
            assert.match(await page.locator('.galleryCount').innerText(),/50/)
            await page.goBack()
            await page.waitForURL('**/studio/gallery?sort=hot')
            await page.goto('http://studio-qa.test/artist/00001')
            await page.getByRole('button',{name:'查看Fixture Author的资料卡'}).click()
            await page.getByRole('heading',{name:'Verified Author'}).waitFor()
            assert.equal(await page.getByRole('dialog').count(),1)
            assert.equal(await page.getByRole('link',{name:'查看主页'}).getAttribute('href'),'/user/00001')
            assert.equal(await page.getByRole('button',{name:'+ 关注'}).count(),1)
            if(output) await page.screenshot({path:join(output,engine+'-'+width+'-'+theme+'-card.png'),fullPage:true})
            await page.getByRole('button',{name:'关闭好友资料卡'}).click()
            assert.equal(await page.getByRole('dialog').count(),0)
            await page.getByRole('button',{name:'Fixture Author',exact:true}).click()
            await page.getByRole('heading',{name:'Verified Author'}).waitFor()
            await page.keyboard.press('Escape')
            assert.equal(await page.getByRole('dialog').count(),0)
          }finally{await context.close()}
        }
      }
    }finally{await browser.close()}
  }
})
