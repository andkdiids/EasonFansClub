import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'
import { first,second,jpeg,movie } from './fixtures/apple-live-photo-media'

const fixture = `
import { useRef,useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ContentImageUploader } from './components/ContentImageUploader'
function Fixture(){
  const ref=useRef(null),[value,setValue]=useState([]),[blocked,setBlocked]=useState(false)
  return <><ContentImageUploader ref={ref} composerGallery value={value} onChange={setValue} onUploadStateChange={state=>setBlocked(state.blocked)}/><output id="blocked" hidden>{String(blocked)}</output><output id="media" hidden>{JSON.stringify(value)}</output></>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
`
const moviePayload=(id:string)=>({name:'clip.mov',mimeType:'video/quicktime',buffer:movie(id,false)})
const pngPayload={name:'photo.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCJ8AAAAASUVORK5CYII=','base64')}

test('Web source chooser never uploads incomplete originals silently; native match, substitute, reject, and cancel remain distinct',{
  skip:process.env.LIVE_PHOTO_QA!=='1',timeout:120_000,
},async()=>{
  const bundle=await buildFixtureBundle(fixture),css=await productionCss()
  const preview=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#d8e7ed"/><circle cx="168" cy="50" r="18" fill="#f3d291"/><path d="M0 140l72-75 48 44 37-28 83 59v20H0z" fill="#7295a2"/><path d="M0 144l65-33 49 20 40-17 86 36v10H0z" fill="#4a7182"/></svg>')).jpeg().toBuffer()
  const jpegPayload={name:'still.jpg',mimeType:'image/jpeg',buffer:Buffer.concat([preview.subarray(0,2),jpeg(first).subarray(2,-2),preview.subarray(2)])}
  for(const [engine,width] of [[chromium,1280],[webkit,390]] as const){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width,height:740}})
      const origin='http://localhost:19481'
      const live:{manual:boolean;id:string}[]=[],cancel:string[]=[]
      let ordinary=0
      let processingNext=false
      const processingIds=new Set<string>()
      await context.route(origin+'/fixture.css',route=>route.fulfill({contentType:'text/css',body:css+'\n'+bundle.css}))
      await context.route(origin+'/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div>'}))
      await context.route('**/api/media/live-photo',route=>{
        if(route.request().method()==='GET')return route.fulfill({json:{canManage:false}})
        const body=route.request().postDataBuffer()!.toString('latin1')
        assert.match(body,/name="cover"; filename="still.jpg"/)
        assert.match(body,/name="video"; filename="clip.mov"/)
        const id='fixture-live-'+(live.length+1)
        if(processingNext){processingIds.add(id);processingNext=false}
        live.push({id,manual:/name="manual"\r\n\r\n1\r\n/.test(body)})
        return route.fulfill({status:202,json:{asset:{id,status:'PROCESSING'}}})
      })
      await context.route('**/api/media/live-photo/*',route=>{
        const id=route.request().url().split('/').at(-1)!
        return route.fulfill({json:{asset:{id,status:processingIds.has(id)?'PROCESSING':'READY'}}})
      })
      await context.route('**/api/media/live-photo/*/cancel',route=>{
        cancel.push(route.request().url().split('/').at(-2)!)
        return route.fulfill({json:{cancelled:true}})
      })
      await context.route('**/api/uploads/content-image',route=>{
        ordinary++;return route.fulfill({json:{url:'https://example.invalid/static-fixture.png'}})
      })
      await context.route('**/fixture-live-*/cover',route=>route.fulfill({contentType:'image/jpeg',body:preview}))
      const page=await context.newPage()
      await page.goto(origin+'/')
      await page.addScriptTag({content:bundle.js})
      const ordinaryPicker=page.locator('input[type=file]').first()
      const specialPicker=page.getByLabel('添加实况照片')
      const waiting=page.getByText('等待选择实况来源',{exact:true})
      const other=page.getByRole('button',{name:'使用这段视频作为替代'})
      const pairedPicker=page.getByLabel('补选动态视频')
      const waitFlag=(state:string)=>page.waitForFunction(state=>document.querySelector('#blocked')?.textContent===state,state)
      const waitMedia=(value:string)=>page.waitForFunction(value=>document.querySelector('#media')?.textContent?.includes(value),value)
      const evidence=process.env.ECFC_QA_EVIDENCE
      if(evidence)await mkdir(evidence,{recursive:true})
      const capture=(label:string)=>evidence?page.screenshot({path:join(evidence,'web-live-photo-'+label+'-'+width+'.png')}):Promise.resolve()
      await ordinaryPicker.setInputFiles(jpegPayload)
      await waiting.waitFor()
      await waitFlag('true')
      await capture('incomplete')
      await pairedPicker.setInputFiles({name:'bad.mov',mimeType:'video/quicktime',buffer:Buffer.from('invalid track')})
      await page.getByText(/无法读取所选视频/).waitFor()
      assert.deepEqual([live.length,ordinary,cancel.length],[0,0,0])
      await page.getByRole('button',{name:'取消',exact:true}).click()
      await waiting.waitFor({state:'hidden'})
      await waitFlag('false')
      assert.deepEqual([live.length,ordinary,cancel.length],[0,0,0])

      await ordinaryPicker.setInputFiles(jpegPayload)
      await pairedPicker.setInputFiles(moviePayload(first))
      await waitMedia('[[live-photo:fixture-live-1]]')
      assert.equal(live[0].manual,false)

      await ordinaryPicker.setInputFiles(jpegPayload)
      await pairedPicker.setInputFiles(moviePayload(second))
      await other.waitFor()
      assert.deepEqual([live.length,ordinary,cancel.length],[1,0,0])
      await capture('substitute-confirm')
      await other.click()
      await waitMedia('[[live-photo:fixture-live-2]]')
      assert.equal(live[1].manual,true)
      await capture('two-ready')

      await specialPicker.setInputFiles(pngPayload)
      await waiting.waitFor()
      assert.equal(ordinary,0)
      await page.getByRole('button',{name:'作为普通图片上传',exact:true}).click()
      await waitMedia('static-fixture.png')
      assert.equal(ordinary,1)

      processingNext=true
      // The processing UI can appear during XHR before the server's asset ID
      // is available. Wait for polling that exact accepted asset before deleting it.
      const processingPoll=page.waitForRequest(request=>request.method()==='GET' && new URL(request.url()).pathname==='/api/media/live-photo/fixture-live-3')
      await ordinaryPicker.setInputFiles(jpegPayload)
      await pairedPicker.setInputFiles(moviePayload(first))
      await processingPoll
      await page.getByText('媒体处理中…',{exact:true}).first().waitFor()
      const cancelSent=page.waitForRequest(request=>request.method()==='POST' && new URL(request.url()).pathname==='/api/media/live-photo/fixture-live-3/cancel')
      await page.getByRole('article').getByRole('button',{name:'删除',exact:true}).click()
      await cancelSent
      await waitFlag('false')
      assert.deepEqual(cancel,['fixture-live-3'])
      assert.doesNotMatch(await page.locator('#media').innerText(),/fixture-live-3/)
      await context.close()
    }finally{await browser.close()}
  }
})
