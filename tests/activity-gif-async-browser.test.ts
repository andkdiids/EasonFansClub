import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
import { BADGE_GIF_PART_BYTES } from '../lib/badge-gif-parts'
import { BADGE_GIF_MAX_SOURCE_BYTES } from '../lib/badge-gif-source-disk'
import { createHash } from 'node:crypto'
test('actual activity image chooser accepts original >5MiB GIF and waits for the background ready URL',{skip:process.env.ECFC_ACTIVITY_GIF_BROWSER_QA!=='1',timeout:90000},async()=>{
  const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
  const comments=Buffer.concat([Buffer.from([0x21,0xfe]),...Array.from({length:22000},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,32)])),Buffer.from([0])])
  const raw=Buffer.concat([gif.subarray(0,-1),comments,Buffer.from([0x3b])])
  const bundle=await buildFixtureBundle([
    "import {createRoot} from 'react-dom/client'",
    "import {useState} from 'react'",
    "import {ActivityImageUploader,uploadActivityImage} from './components/activities/ActivityImageUploader'",
    "function Fixture(){const [file,setFile]=useState(null);const [status,setStatus]=useState('idle');const [url,setUrl]=useState('');return <><ActivityImageUploader label='Fixture' status={status} onSelectionChange={s=>setFile(s.file)} /><button id='save' disabled={!file} onClick={async()=>{setStatus('uploading');try{setUrl(await uploadActivityImage(file));setStatus('success')}catch(e){setUrl(String(e));setStatus('error')}}}>Save</button><output id='url'>{url}</output></>}",
    "createRoot(document.getElementById('root')).render(<Fixture/>)"
  ].join('\n'))
  const browser=await chromium.launch()
  try{
    const page=await browser.newPage({viewport:{width:390,height:700}})
    let partCount=0,queued=false,checks=0
    const received=new Map<number,string>()
    const url='https://media.fixture.invalid/activity.gif'
    await page.route('https://post-qa.test/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'}))
    await page.route('**/api/uploads/activity-image/chunks',route=>route.fulfill({json:{enabled:true,maxBytes:BADGE_GIF_MAX_SOURCE_BYTES}}))
    await page.route('**/api/uploads/activity-image/chunks?*',async route=>{
      const req=route.request(),query=new URL(req.url()).searchParams,id=query.get('id')
      if(!query.size)return route.fulfill({json:{enabled:true,maxBytes:BADGE_GIF_MAX_SOURCE_BYTES}})
      switch(query.get('action')){
        case 'init':assert.equal(Number(query.get('bytes')),raw.length);return route.fulfill({json:{assetId:id,state:'UPLOADING',partBytes:BADGE_GIF_PART_BYTES}})
        case 'status':if(queued){checks++;return route.fulfill({json:{assetId:id,state:checks>1?'READY':'PROCESSING',url:checks>1?url:null}})}
          return route.fulfill({json:{assetId:id,state:'UPLOADING',parts:[...received].map(([index,sha256])=>({index,sha256}))}})
        case 'part':{const index=Number(query.get('index')),body=req.postDataBuffer()!;assert.deepEqual(body,raw.subarray(index*BADGE_GIF_PART_BYTES,(index+1)*BADGE_GIF_PART_BYTES));const hash=createHash('sha256').update(body).digest('hex');assert.equal(query.get('sha256'),hash);received.set(index,hash);partCount++;return route.fulfill({json:{index}})}
        case 'complete':queued=true;return route.fulfill({status:202,json:{assetId:id,state:'QUEUED'}})
        default:throw Error('Unexpected activity upload')
      }
    })
    await page.route('**/api/uploads/activity-image',()=>{throw Error('large original must not use legacy 5MB route')})
    await page.goto('https://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    await page.locator('input[type=file]').setInputFiles({name:'original.gif',mimeType:'image/gif',buffer:raw})
    await page.waitForFunction(()=>!document.querySelector<HTMLButtonElement>('#save')?.disabled||Boolean(document.querySelector('[role=alert]')))
    assert.equal(await page.locator('#save').isEnabled(),true,JSON.stringify({alert:await page.getByRole('alert').allTextContents(),secure:await page.evaluate(()=>({secure:isSecureContext,crypto:typeof crypto?.subtle,uuid:typeof crypto?.randomUUID}))}));await page.locator('#save').click()
    await page.locator('#url').getByText(url).waitFor()
    assert.equal(partCount,2);assert.equal(checks,2)
  }finally{await browser.close()}
})
