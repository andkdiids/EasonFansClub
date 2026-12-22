import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { studioOwnerStorageKey } from '../lib/studio/storage'

const require=createRequire(import.meta.url)
const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}

test('studio private storage owner keys are injective; guests cannot borrow a user namespace',()=>{
  assert.notEqual(studioOwnerStorageKey('studio',null),studioOwnerStorageKey('studio','guest'))
  assert.notEqual(studioOwnerStorageKey('studio','user-a'),studioOwnerStorageKey('studio','user-b'))
  assert.throws(()=>studioOwnerStorageKey('studio',undefined as unknown as null))
})
test('real IndexedDB, fallback drafts and recent projects never cross account or guest; legacy entries remain intact',{skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
  const bundle=await esbuild.build({stdin:{loader:'ts',resolveDir:process.cwd(),contents:"import * as storage from './lib/studio/storage'; Object.assign(window,{studioTest:storage})"},bundle:true,write:false,platform:'browser',alias:{'@':process.cwd()}})
  const browser=await chromium.launch()
  try{
    const page=await browser.newPage()
    await page.route('http://studio-qa.test/**',route=>route.fulfill({body:'<html></html>',contentType:'text/html'}))
    await page.goto('http://studio-qa.test/')
    await page.addScriptTag({content:'window.__name=fn=>fn'});await page.addScriptTag({content:bundle.outputFiles[0].text})
    const result=await page.evaluate(async()=>{
      const s=(window as unknown as {studioTest:typeof import('../lib/studio/storage')}).studioTest
      const now=new Date().toISOString()
      const project=(title:string)=>({id:'same-project-id',toolSlug:'beads',title,version:1,data:{version:1,tool:'beads',title},visibility:'PRIVATE' as const,reviewStatus:'NONE' as const,createdAt:now,updatedAt:now})
      localStorage.setItem('eason-studio-project-index-v1',JSON.stringify([project('legacy-unowned')]))
      localStorage.setItem('draft:beads',JSON.stringify({version:1,tool:'beads',title:'legacy-unowned-draft'}))
      const old=await new Promise<IDBDatabase>((resolve,reject)=>{
        const q=indexedDB.open('eason-studio-local',1)
        q.onupgradeneeded=()=>{q.result.createObjectStore('projects',{keyPath:'id'});q.result.createObjectStore('drafts')}
        q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)
      })
      await new Promise<void>((resolve,reject)=>{
        const tx=old.transaction('projects','readwrite')
        tx.objectStore('projects').put(project('legacy-unowned-db'))
        tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error)
      })
      old.close()
      const initially=await Promise.all([s.getLocalStudioProject('same-project-id','account-a'),s.readStudioDraft('beads','account-a'),s.readStudioDraft('beads')])
      if(initially.some(Boolean)||s.listLocalStudioProjects('account-a').length)throw Error('unowned data must be quarantined')
      if(!s.hasUnassignedStudioProjects())throw Error('old content must remain detectable without exposing it')
      for(const [owner,title] of [['account-a','A'],['account-b','B'],[null,'Guest']] as const){
        if(!await s.saveLocalStudioProject(project(title),owner))throw Error('actual IndexedDB write failed')
        if(!await s.writeStudioDraft('beads',{version:1,tool:'beads',title},owner))throw Error('actual draft write failed')
        s.recordStudioEvent(title,'project_save',owner)
      }
      const names=await Promise.all(['account-a','account-b',null].map(async owner=>({
        name:(await s.getLocalStudioProject('same-project-id',owner))?.title,
        draft:(await s.readStudioDraft('beads',owner))?.title,
        index:s.listLocalStudioProjects(owner).map(p=>p.title),
        recent:s.listRecentStudioEvents(owner).map(e=>e.toolSlug)
      })))
      const storedA=localStorage.getItem(s.studioOwnerStorageKey('draft:beads','account-a'))
      const savedFrame=await s.writeStudioDraft('avatar-frame:12345:new',{version:1,tool:'avatar-frame',title:'existing owned frame'})
      const frame=(await s.readStudioDraft('avatar-frame:12345:new'))?.title
      await s.deleteLocalStudioProject('same-project-id','account-a')
      s.clearStudioDraft('beads','account-a')
      const bStill=(await s.getLocalStudioProject('same-project-id','account-b'))?.title
      const legacyStill=JSON.parse(localStorage.getItem('eason-studio-project-index-v1')||'[]')[0]?.title
      return {names,storedA,savedFrame,frame,bStill,legacyStill,oldDraft:JSON.parse(localStorage.getItem('draft:beads')||'null')?.title,deletedA:await s.getLocalStudioProject('same-project-id','account-a')}
    })
    assert.deepEqual(result.names,[{name:'A',draft:'A',index:['A'],recent:['A']},{name:'B',draft:'B',index:['B'],recent:['B']},{name:'Guest',draft:'Guest',index:['Guest'],recent:['Guest']}])
    assert.equal(result.storedA,null);assert.equal(result.savedFrame,true);assert.equal(result.frame,'existing owned frame')
    assert.equal(result.bStill,'B');assert.equal(result.legacyStill,'legacy-unowned');assert.equal(result.oldDraft,'legacy-unowned-draft');assert.equal(result.deletedA,null)
  }finally{await browser.close()}
})
