import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const require=createRequire(import.meta.url)
const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
test('actual binary draft persists only in its owner namespace and same-owner concurrent saves use one revision',{skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
  const bundle=await esbuild.build({stdin:{loader:'ts',resolveDir:process.cwd(),contents:"import * as storage from './lib/web-account-local-editor-draft'; window.localDraftTest=storage"},bundle:true,write:false,platform:'browser',alias:{'@':process.cwd()},define:{'process.env.NODE_ENV':'"production"'}})
  const browser=await chromium.launch()
  try{
    const context=await browser.newContext()
    await context.route('http://localhost:31876/**',route=>route.fulfill({body:'<html></html>',contentType:'text/html'}))
    const pages=await Promise.all([context.newPage(),context.newPage()])
    for(const page of pages){await page.goto('http://localhost:31876/');await page.addScriptTag({content:'window.__name=fn=>fn'});await page.addScriptTag({content:bundle.outputFiles[0].text})}
    const [first,second]=pages
    const created=await first.evaluate(async()=>{
      const s=(window as unknown as {localDraftTest:typeof import('../lib/web-account-local-editor-draft')}).localDraftTest
      const aFile=new File(['A confidential pixels'],'a.png',{type:'image/png'})
      const bFile=new File(['B own pixels'],'b.png',{type:'image/png'})
      const a=await s.writePrivateEditorDraft('owner-a','salon-upload','rev0',{files:[aFile],title:'A'})
      const bBefore=await s.readPrivateEditorDraft('owner-b','salon-upload')
      const b=await s.writePrivateEditorDraft('owner-b','salon-upload','rev0',{files:[bFile],title:'B'})
      return {a,b,bBefore}
    })
    assert.ok(created.a&&created.b);assert.equal(created.bBefore,null)
    const concurrent=await Promise.all(pages.map((page,i)=>page.evaluate(async({revision,i})=>{
      const s=(window as unknown as {localDraftTest:typeof import('../lib/web-account-local-editor-draft')}).localDraftTest
      return s.writePrivateEditorDraft('owner-a','salon-upload','rev'+i,{title:'A '+i,files:[new File(['A revision '+i],'a.png',{type:'image/png'})]},revision)
    },{revision:created.a!,i})))
    assert.equal(concurrent.filter(Boolean).length,1)
    const final=await second.evaluate(async(oldRevision)=>{
      const s=(window as unknown as {localDraftTest:typeof import('../lib/web-account-local-editor-draft')}).localDraftTest
      const a=await s.readPrivateEditorDraft<{title:string;files:File[]}>('owner-a','salon-upload')
      const b=await s.readPrivateEditorDraft<{title:string;files:File[]}>('owner-b','salon-upload')
      const failedDelete=await s.deletePrivateEditorDraft('owner-a','salon-upload',oldRevision)
      const still=await s.readPrivateEditorDraft('owner-a','salon-upload')
      const deleted=await s.deletePrivateEditorDraft('owner-a','salon-upload',a!.revision)
      return {a:a?.data.title,aBytes:await a?.data.files[0].text(),b:b?.data.title,bBytes:await b?.data.files[0].text(),failedDelete,still:Boolean(still),deleted,bStill:Boolean(await s.readPrivateEditorDraft('owner-b','salon-upload')),aGone:await s.readPrivateEditorDraft('owner-a','salon-upload')}
    },created.a!)
    assert.equal(final.a,'A '+concurrent.findIndex(Boolean));assert.equal(final.aBytes,'A revision '+concurrent.findIndex(Boolean))
    assert.equal(final.b,'B');assert.equal(final.bBytes,'B own pixels');assert.equal(final.failedDelete,false);assert.equal(final.still,true);assert.equal(final.deleted,true);assert.equal(final.bStill,true);assert.equal(final.aGone,null)
  }finally{await browser.close()}
})
