import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { useState } from 'react'
  import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
  import { ProfileCollectionCreateDialog } from './components/ProfileCollectionDialog'
  import { ProfilePostBatchBar } from './components/ProfilePostGroups'
  function Fixture() {
    const [open,setOpen] = useState(false)
    const [groups,setGroups] = useState([])
    const [selection,setSelection] = useState(['post-a','post-b'])
    const add = group => setGroups(prev => [...prev,{...group,postCount:0}])
    return <div style={{minHeight:'230vh'}}>
      <button onClick={()=>setOpen(true)}>打开新建合集</button>
      <div>{groups.map(group=><span key={group.id}>{group.name}</span>)}</div>
      <ProfileCollectionCreateDialog open={open} onClose={()=>setOpen(false)} onCreated={add}/>
      <ProfilePostBatchBar groupId="" selectedIds={selection} groups={groups} onDone={()=>{}}
        onClear={()=>setSelection([])} onCreated={add} onDelete={()=>{}} onExit={()=>setSelection([])}/>
    </div>
  }
  createRoot(document.getElementById('root')).render(<><OverlayScrollBoundaries/><Fixture/></>)
`

test('collection modal retains input on failure and lets a batch create, select and join a collection', {
  skip: process.env.PROFILE_COLLECTION_V2_QA !== '1', timeout: 90_000,
}, async () => {
  const evidence = process.env.PROFILE_COLLECTION_V2_EVIDENCE
  if(evidence) await mkdir(evidence,{recursive:true})
  const fixture = await buildFixtureBundle(entry)
  const siteCss = await productionCss()
  for (const [engine,width] of [[chromium,1280],[webkit,360]] as const) {
    const browser=await engine.launch()
    try {
      const ctx=await browser.newContext({viewport:{width,height:760},isMobile:width<768,hasTouch:width<768})
      await serveShell(ctx,siteCss+'\n'+fixture.css)
      const page=await ctx.newPage()
      let creations=0
      let submitted: unknown
      await page.route('**/api/profile/post-groups',async route=>{
        const {name,description,visibility}=route.request().postDataJSON()
        if(++creations===1) return route.fulfill({status:409,json:{message:'测试：名称已存在'}})
        return route.fulfill({json:{group:{id:'g-'+creations,name,description,visibility,sortOrder:creations}}})
      })
      await page.route('**/api/profile/post-groups/*/posts',async route=>{
        submitted={path:new URL(route.request().url()).pathname,body:route.request().postDataJSON()}
        await route.fulfill({json:{ok:true,moved:1,unchanged:1,skipped:0}})
      })
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:fixture.js})
      await page.getByRole('button',{name:'打开新建合集'}).click()
      const creation=page.getByRole('dialog',{name:'新建合集'})
      await creation.waitFor()
      if(evidence) await page.screenshot({path:join(evidence,'create-collection-'+engine.name()+'.png')})
      await page.waitForFunction(()=>document.documentElement.hasAttribute('data-app-scroll-lock'))
      const box=await creation.boundingBox()
      assert.ok(box && box.x>=0 && box.x+box.width<=width && box.y>=0 && box.y+box.height<=760)
      await creation.getByLabel('合集名称').fill('创作集 A')
      await creation.getByLabel('合集简介').fill('测试保留的简介')
      await creation.getByRole('button',{name:'创建',exact:true}).click()
      await creation.getByRole('alert').waitFor()
      assert.equal(await creation.getByLabel('合集简介').inputValue(),'测试保留的简介')
      await creation.getByRole('button',{name:'创建',exact:true}).click()
      await creation.waitFor({state:'hidden'})
      await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-app-scroll-lock'))
      await page.getByRole('button',{name:'加入合集',exact:true}).click()
      const picker=page.getByRole('dialog',{name:'加入合集'})
      await picker.getByRole('button',{name:/创作集 A/}).waitFor()
      await picker.getByRole('button',{name:'新建合集',exact:true}).click()
      await creation.getByLabel('合集名称').fill('创作集 B')
      await creation.getByRole('button',{name:'创建',exact:true}).click()
      await creation.waitFor({state:'hidden'})
      assert.equal(await picker.getByRole('button',{name:/创作集 B/}).getAttribute('aria-pressed'),'true')
      if(evidence) await page.screenshot({path:join(evidence,'batch-choose-collection-'+engine.name()+'.png')})
      await picker.getByRole('button',{name:'确认加入',exact:true}).click()
      await picker.waitFor({state:'hidden'})
      assert.deepEqual(submitted,{path:'/api/profile/post-groups/g-3/posts',body:{postIds:['post-a','post-b'],mode:'add'}})
      await page.getByRole('status').filter({hasText:'已加入1 篇，1 篇无需更改'}).waitFor()
      await ctx.close()
    } finally { await browser.close() }
  }
})
