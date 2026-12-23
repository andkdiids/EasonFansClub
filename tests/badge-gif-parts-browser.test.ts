import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import { mkdtemp,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
import { BADGE_GIF_PART_BYTES } from '../lib/badge-gif-parts'
test('actual admin browser large GIF entry resumes completed chunks after an interrupted finalize',{timeout:90000,skip:process.env.BADGE_MUSEUM_ORIGINAL_GIF_QA!=='1'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ecfc-large-gif-browser-'))
  const browser=await chromium.launch()
  try{
    const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
    const comments=Buffer.concat([Buffer.from([0x21,0xfe]),...Array.from({length:17000},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,32)])),Buffer.from([0])])
    const raw=Buffer.concat([gif.subarray(0,-1),comments,Buffer.from([0x3b])])
    const file=join(dir,'fixture.gif');await writeFile(file,raw)
    const bundle=await buildFixtureBundle("import {createRoot} from 'react-dom/client';import {BadgeGifArtworkAdmin} from './app/admin/badges/BadgeGifArtworkAdmin';createRoot(document.getElementById('root')).render(<BadgeGifArtworkAdmin badgeId='fixture' onApplied={()=>{}} />)")
    const context=await browser.newContext({viewport:{width:390,height:700}})
    const page=await context.newPage()
    const parts=new Map<number,string>();let id:string|null=null,completion=0,uploads=0
    await page.route('https://post-qa.test/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'}))
    await page.route('**/api/admin/badges/motion?badgeId=fixture',route=>route.fulfill({json:{jobs:[]}}))
    await page.route('**/api/admin/badges/fixture/motion',route=>route.fulfill({json:{revision:'test',assetId:null}}))
    await page.route('**/api/admin/badges/motion/chunks?*',async route=>{
      const query=new URL(route.request().url()).searchParams
      if(id===null)id=query.get('id');else assert.equal(query.get('id'),id)
      switch(query.get('action')){
        case 'init':assert.equal(Number(query.get('bytes')),raw.length);return route.fulfill({json:{assetId:id,state:'UPLOADING',partBytes:BADGE_GIF_PART_BYTES}})
        case 'status':return route.fulfill({json:{assetId:id,state:'UPLOADING',partBytes:BADGE_GIF_PART_BYTES,parts:[...parts].map(([index,sha256])=>({index,sha256}))}})
        case 'part':{uploads++;const index=Number(query.get('index')),buf=route.request().postDataBuffer()!;assert.deepEqual(buf,raw.subarray(index*BADGE_GIF_PART_BYTES,(index+1)*BADGE_GIF_PART_BYTES));assert.equal(createHash('sha256').update(buf).digest('hex'),query.get('sha256'));parts.set(index,query.get('sha256')!);return route.fulfill({json:{index}})}
        case 'complete':completion++;return route.fulfill(completion===1?{status:503,json:{code:'BADGE_GIF_UPLOAD_UNCONFIRMED'}}:{status:202,json:{assetId:id,state:'QUEUED'}})
        default:throw Error('Unexpected request')
      }
    })
    await page.goto('https://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    await page.locator('summary').click()
    await page.locator('input[type=file]').setInputFiles(file)
    await page.getByRole('status').getByText(/暂时无法完成/).waitFor()
    assert.equal(uploads,2)
    await page.locator('input[type=file]').setInputFiles(file)
    await page.getByRole('status').getByText(/原件已暂存在服务器/).waitFor()
    assert.equal(completion,2);assert.equal(uploads,2)
  }finally{await browser.close();await rm(dir,{recursive:true,force:true})}
})
