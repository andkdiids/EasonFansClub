import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'
import { createStoredPostDraft, postDraftLocalCopyPrefix, postDraftStorageKey, postDraftConflictStorageKey } from '../lib/post-draft'
import type { LifecycleDraftEntry } from '../lib/post-draft-lifecycle-client'

const ids=['c7e7e1e6-53ac-4744-b760-cd179dc9d3ab','c2561c24-d146-48a7-aeb6-2066c384c01d','89ce7700-6297-42eb-8d42-f8c6bf096ff2']
const owner='draft-browser-qa'
const updatedAt='2026-12-19T12:00:00.000Z'
const board={id:'qa-board',name:'測試板塊',slug:'forum'}
const payload={boardId:board.id,title:'',content:'保留下來的原草稿正文',richContent:null,imageUrls:[],pendingSticker:null,topicNames:[],expiryType:null}
const row=(id:string,title:string,state:LifecycleDraftEntry['state']='ACTIVE'):LifecycleDraftEntry=>({
  id,version:3,state,updatedAt,draft:{...payload,title,id,version:3,updatedAt},
})
const entry = `
  import { createRoot } from 'react-dom/client'
  import { DraftLifecycleBox } from './components/DraftLifecycleBox'
  import { PostCreateForm } from './components/PostCreateForm'
  createRoot(document.getElementById('root')).render(location.hash==='#editor'
    ? <PostCreateForm lifecycle lifecycleWrites userId="${owner}" cloudDraftId="${ids[2]}" boards={[{id:'qa-board',name:'測試板塊',slug:'forum'}]} initialScheduleNow="2026-12-19T12:00:00.000Z" canScheduleNextDay={false} />
    : <DraftLifecycleBox userId="${owner}" />)
`

test('Web V2 draft box: actual UI batch, long press, root entry status and edited identity', {
  skip:process.env.PROFILE_QA!=='1',timeout:120_000,
},async()=>{
  const bundle=await buildFixtureBundle(entry)
  const css=await productionCss()
  const browser=await chromium.launch(process.env.ECFC_QA_BROWSER_PATH ? {executablePath:process.env.ECFC_QA_BROWSER_PATH} : undefined)
  try{
    const ctx=await browser.newContext({viewport:{width:360,height:720},hasTouch:true})
    await serveShell(ctx,css+'\n'+bundle.css)
    const items=new Map([row(ids[0],'草稿 A'),row(ids[1],'草稿 B'),row(ids[2],'暫在處理','SUBMITTING')].map(r=>[r.id,r]))
    const deleteRequests:unknown[]=[]
    let offline=false
    let badReceipt=true
    await ctx.route('**/api/posts/draft*',async route=>{
      if(offline) return route.abort()
      assert.equal(route.request().headers()['x-post-draft-lifecycle'],'2')
      if(route.request().method()==='DELETE'){
        const data=route.request().postDataJSON()
        const targets=data.drafts as Array<{id:string;version:number}>
        if(targets.some(draft=>{
          const current=items.get(draft.id)
          return !current || (current.state!=='DELETED' && (current.state!=='ACTIVE' || current.version!==draft.version))
        })) return route.fulfill({status:409,json:{code:'DRAFT_CONFLICT'}})
        if(badReceipt) { badReceipt=false; return route.fulfill({json:{ok:true,deleted:[targets[0].id]}}) }
        if(targets.some(({id})=>items.get(id)?.state==='ACTIVE')) deleteRequests.push(data)
        for(const draft of targets){
          const current=items.get(draft.id)!
          if(current.state==='ACTIVE') items.set(draft.id,{...current,state:'DELETED',draft:null,version:current.version+1})
        }
        return route.fulfill({json:{ok:true,deleted:targets.map(({id})=>id)}})
      }
      const selected=new URL(route.request().url()).searchParams.getAll('id')
      const drafts=[...items.values()].filter(r=>selected.length?selected.includes(r.id):['ACTIVE','SUBMITTING'].includes(r.state))
      return route.fulfill({json:{drafts,legacyDraft:null,nextCursor:null,writesEnabled:true}})
    })
    const page=await ctx.newPage()
    await page.goto('http://post-qa.test/')
    const cacheKey=postDraftLocalCopyPrefix(owner)+ids[0]
    await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[cacheKey,JSON.stringify(createStoredPostDraft({...payload,title:'過期本機副本'},3,updatedAt,ids[0]))])
    await page.addScriptTag({content:bundle.js})
    await page.getByRole('heading',{name:'草稿 A'}).waitFor()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false)
    await page.getByText('影片處理中，草稿已保留').waitFor()
    const first=page.locator('article').filter({hasText:'草稿 A'})
    await first.dispatchEvent('pointerdown',{pointerType:'touch',clientX:10,clientY:10})
    await page.getByRole('checkbox',{name:'選取 草稿 A'}).waitFor()
    assert.equal(await page.getByRole('checkbox',{name:'選取 草稿 A'}).isChecked(),true)
    assert.equal(await page.getByRole('checkbox',{name:'選取 暫在處理'}).count(),0)
    await page.getByRole('button',{name:'全選',exact:true}).click()
    await page.getByRole('button',{name:'取消全選',exact:true}).click()
    await page.getByRole('button',{name:'全選',exact:true}).click()
    await page.getByRole('button',{name:'刪除所選（2）'}).click()
    const confirm=page.getByRole('dialog',{name:'確定刪除 2 份草稿？'})
    await confirm.getByRole('button',{name:'確認刪除'}).click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.getByRole('heading',{name:'草稿 A'}).count(),1)
    assert.equal(await page.getByRole('heading',{name:'草稿 B'}).count(),1)
    assert.equal(await page.evaluate(key=>localStorage.getItem(key)!==null,cacheKey),true)
    await page.getByRole('button',{name:'刪除所選（2）'}).click()
    await confirm.getByRole('button',{name:'確認刪除'}).click()
    await page.getByRole('heading',{name:'草稿 A'}).waitFor({state:'detached'})
    assert.equal(await page.getByRole('heading',{name:'草稿 B'}).count(),0)
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),cacheKey),null)
    assert.equal(deleteRequests.length,1)
    const expectedIds=[...ids.slice(0,2)].sort()
    assert.deepEqual((deleteRequests[0] as {drafts:{id:string;version:number}[]}).drafts.map(row=>row.id).sort(),expectedIds)
    offline=true
    await page.getByRole('button',{name:'重新整理'}).click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.getByRole('heading',{name:'暫在處理'}).count(),1)
    offline=false
    items.set(ids[2],{...items.get(ids[2])!,state:'ACTIVE',draft:row(ids[2],'同步回來').draft})
    await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    await page.getByText('影片處理中，草稿已保留').waitFor({state:'detached'})
    await page.setViewportSize({width:1280,height:720})
    await page.getByRole('button',{name:'完成',exact:true}).click()
    await page.locator('article').filter({hasText:'同步回來'}).getByRole('button',{name:'刪除',exact:true}).click()
    const single=page.getByRole('dialog',{name:'確定刪除此草稿？'})
    await single.getByText('刪除後將無法復原。').waitFor()
    await single.getByRole('button',{name:'確認刪除'}).click()
    await page.getByRole('heading',{name:'同步回來'}).waitFor({state:'detached'})
    assert.equal(deleteRequests.length,2)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false)
    await ctx.close()
  } finally{await browser.close()}
})

test('V2 composer consumes remote terminal status and keeps async submission cache', {
  skip:process.env.PROFILE_QA!=='1',timeout:120_000,
},async()=>{
  const bundle=await buildFixtureBundle(entry)
  const css=await productionCss()
  const browser=await chromium.launch(process.env.ECFC_QA_BROWSER_PATH ? {executablePath:process.env.ECFC_QA_BROWSER_PATH} : undefined)
  try{
    for(const mode of ['remote-delete','pending'] as const){
      const ctx=await browser.newContext({viewport:{width:1280,height:720}})
      await serveShell(ctx,css+'\n'+bundle.css)
      let current=row(ids[2],'原草稿')
      let puts=0,posts=0
      await ctx.route('**/api/posts/draft*',async route=>{
        assert.equal(route.request().headers()['x-post-draft-lifecycle'],'2')
        if(route.request().method()==='PUT'){
          puts++
          const body=route.request().postDataJSON()
          assert.equal(body.draftId,ids[2]);
          if(current.state==='DELETED' || current.state==='PUBLISHED') return route.fulfill({status:409,json:{code:'DRAFT_GONE',draft:current}})
          if(body.expectedVersion!==current.version) return route.fulfill({status:409,json:{code:'DRAFT_CONFLICT',draft:current}})
          current={...current,version:current.version+1,draft:{...current.draft!,...body,version:current.version+1}}
          return route.fulfill({json:{draft:current}})
        }
        return route.fulfill({json:{drafts:[current],legacyDraft:null,nextCursor:null,writesEnabled:true}})
      })
      await ctx.route('**/api/posts*',async route=>{
        if(new URL(route.request().url()).pathname!=='/api/posts') return route.fallback()
        assert.equal(route.request().method(),'POST');posts++
        const h=route.request().headers()
        assert.equal(h['x-post-draft-id'],ids[2]);assert.equal(h['x-post-draft-version'],String(current.version))
        assert.equal(h['x-post-draft-lifecycle'],'2')
        current={...current,state:'SUBMITTING'}
        return route.fulfill({status:201,json:{post:{id:'test-post'},videoProcessingStatus:'PROCESSING'}})
      })
      const page=await ctx.newPage();await page.goto('http://post-qa.test/#editor');await page.addScriptTag({content:bundle.js})
      const title=page.getByPlaceholder('请输入帖子标题')
      await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[placeholder="请输入帖子标题"]')?.value==='原草稿')
      await title.fill('編輯後的草稿')
      if(mode==='remote-delete'){
        current={...current,state:'DELETED',version:4,draft:null}
        await page.evaluate(()=>window.dispatchEvent(new Event('online')))
        await page.getByText('此草稿已在其他裝置刪除。',{exact:false}).waitFor()
        const prior=puts
        await title.fill('不得復活')
        await page.waitForTimeout(1300)
        assert.equal(puts,prior);assert.equal(posts,0)
        assert.equal(await page.evaluate(key=>localStorage.getItem(key),postDraftLocalCopyPrefix(owner)+ids[2]),null)
      }else {
        await page.getByRole('button',{name:'发布',exact:true}).click()
        const accepted=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/posts' && response.request().method()==='POST')
        await page.getByRole('button',{name:'确认发布',exact:true}).click()
        assert.equal((await accepted).status(),201)
        await page.waitForFunction(()=>!document.querySelector('[role="dialog"]'))
        assert.equal(posts,1)
        assert.ok(puts>=1,'publication must acknowledge edited save first')
        const cached=await page.evaluate(key=>localStorage.getItem(key),postDraftLocalCopyPrefix(owner)+ids[2])
        assert.equal(JSON.parse(cached||'{}').title,'編輯後的草稿')
      }
      await ctx.close()
    }
  }finally{await browser.close()}
})

test('legacy draft box deletes exact browser snapshots offline without changing cloud or another owner', {
  skip:process.env.PROFILE_QA!=='1',timeout:120_000,
},async()=>{
  const other=owner+'-other'
  const cloud={id:'cloud-legacy-fixture',title:'云端保留',summary:'Cloud content',boardName:'QA',updatedAt,updatedAtLabel:updatedAt,imageCount:0,imageUrl:null,version:3}
  const bundle=await buildFixtureBundle("import {createRoot} from 'react-dom/client'; import {DraftBox} from './components/DraftBox'; const owner=location.hash==='#other'?"+JSON.stringify(other)+":"+JSON.stringify(owner)+"; createRoot(document.getElementById('root')).render(<DraftBox key={owner} userId={owner} initialDraft={"+JSON.stringify(cloud)+"} />)")
  const css=await productionCss()
  const keys=ids.map(id=>postDraftLocalCopyPrefix(owner)+id)
  const otherKey=postDraftLocalCopyPrefix(other)+ids[0]
  const hiddenKey=postDraftStorageKey(owner)
  const conflictKey=postDraftConflictStorageKey(owner)
  const raw=(title:string,content=payload.content,serverDraftId?:string)=>JSON.stringify(createStoredPostDraft({...payload,title,content},serverDraftId?3:null,updatedAt,serverDraftId))
  for(const [engine,width,theme] of [[chromium,1280,'light'],[webkit,320,'dark']] as const){
    const browser=await engine.launch(engine===chromium&&process.env.ECFC_QA_BROWSER_PATH?{executablePath:process.env.ECFC_QA_BROWSER_PATH}:undefined)
    try{
      const ctx=await browser.newContext({viewport:{width,height:760},colorScheme:theme})
      await serveShell(ctx,css+'\n'+bundle.css)
      let requests=0
      await ctx.route('**/api/posts/draft*',route=>{requests++;return route.abort()})
      const page=await ctx.newPage()
      await page.goto('http://post-qa.test/')
      await page.evaluate(entries=>{for(const [key,value] of entries)localStorage.setItem(key,value)},[
        [keys[0],raw('重复标题')],[keys[1],raw('重复标题')],[keys[2],raw('更新中')],
        [otherKey,raw('另一账号')],[hiddenKey,raw('同步云端',payload.content,cloud.id)],[conflictKey,raw('冲突备份')],
      ])
      await page.addScriptTag({content:bundle.js})
      const region=page.getByRole('region',{name:'本机独立草稿'})
      await region.getByText('重复标题').first().waitFor()
      assert.equal(await region.getByText('重复标题').count(),2)
      assert.equal(await region.getByText('另一账号').count(),0)
      assert.equal(await region.getByText('同步云端').count(),0)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      const first=region.getByRole('link',{name:/重复标题/}).filter({hasText:'重复标题'}).first()
      const firstRow=first.locator('..')
      await firstRow.getByRole('button',{name:'删除',exact:true}).click()
      const single=page.getByRole('dialog',{name:'确认删除这份本机草稿？'})
      await single.getByRole('button',{name:'取消'}).click()
      assert.equal(await region.getByText('重复标题').count(),2)
      await firstRow.getByRole('button',{name:'删除',exact:true}).click()
      // Removal is browser-local and succeeds with no network.
      await ctx.setOffline(true)
      await single.getByRole('button',{name:'确认删除'}).click()
      await region.getByText('重复标题').first().waitFor()
      assert.equal(await region.getByText('重复标题').count(),1)
      assert.equal((await page.evaluate(keys=>keys.filter(key=>localStorage.getItem(key)===null),keys.slice(0,2))).length,1)
      await ctx.setOffline(false)
      await region.getByRole('button',{name:'管理'}).click()
      await region.getByRole('button',{name:'全选',exact:true}).click()
      await region.getByRole('button',{name:'取消全选'}).click()
      assert.equal(await region.getByRole('button',{name:'删除所选（0）'}).isDisabled(),true)
      await region.getByRole('button',{name:'全选',exact:true}).click()
      await region.getByRole('button',{name:'删除所选（3）'}).click()
      const batch=page.getByRole('dialog',{name:'确认删除 3 份本机草稿？'})
      // An edit in another tab changes content with exactly the same timestamp.
      const tab=await ctx.newPage()
      await tab.goto('http://post-qa.test/')
      const changed=raw('更新中','新编辑，时间戳不变')
      await tab.evaluate(([key,value])=>localStorage.setItem(key,value),[keys[2],changed])
      // Simulate an independent storage failure and ensure other exact copies still delete.
      await page.evaluate(key=>{
        const original=Storage.prototype.removeItem
        Storage.prototype.removeItem=function(current){if(current===key)throw new DOMException('blocked','SecurityError');return original.call(this,current)}
      },conflictKey)
      await batch.getByRole('button',{name:'确认删除'}).click()
      await region.getByRole('alert').waitFor()
      assert.match(await region.getByRole('alert').innerText(),/2 份/)
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),keys[2]),changed)
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),conflictKey),raw('冲突备份'))
      assert.equal(await region.getByText('重复标题').count(),0)
      assert.equal(await page.getByRole('heading',{name:'云端保留'}).count(),1)
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),hiddenKey),raw('同步云端',payload.content,cloud.id))
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),otherKey),raw('另一账号'))
      await tab.goto('http://post-qa.test/#other')
      await tab.addScriptTag({content:bundle.js})
      await tab.getByRole('region',{name:'本机独立草稿'}).getByText('另一账号').waitFor()
      assert.equal(await tab.getByText('更新中',{exact:true}).count(),0)
      await tab.close()
      // Reload unblocks storage and reselects only actual current copies.
      await page.reload(); await page.addScriptTag({content:bundle.js})
      await region.getByRole('button',{name:'管理'}).click()
      await region.getByRole('button',{name:'全选',exact:true}).click()
      await region.getByRole('button',{name:'删除所选（2）'}).click()
      await page.getByRole('dialog',{name:'确认删除 2 份本机草稿？'}).getByRole('button',{name:'确认删除'}).click()
      await region.getByText('已删除 2 份本机草稿。').waitFor()
      assert.equal(await page.evaluate(keys=>keys.every(key=>localStorage.getItem(key)===null),[...keys,conflictKey]),true)
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),otherKey),raw('另一账号'))
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),hiddenKey),raw('同步云端',payload.content,cloud.id))
      // A repeated confirmation after another tab has already removed
      // the same exact snapshot is harmless and never deletes a different key.
      await page.evaluate(([key,value])=>{localStorage.setItem(key,value);window.dispatchEvent(new Event('focus'))},[keys[0],raw('再次确认')])
      await region.getByRole('button',{name:'完成',exact:true}).click()
      await region.getByText('再次确认',{exact:true}).waitFor()
      await region.getByRole('button',{name:'删除',exact:true}).click()
      await page.evaluate(key=>localStorage.removeItem(key),keys[0])
      await page.getByRole('dialog',{name:'确认删除这份本机草稿？'}).getByRole('button',{name:'确认删除'}).click()
      await region.getByText('已删除 1 份本机草稿。').waitFor()
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),otherKey),raw('另一账号'))
      assert.equal(requests,0)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await ctx.close()
    }finally{await browser.close()}
  }
})