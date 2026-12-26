import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright'
import { chromium,webkit } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle,productionCss } from './fixtures/post-detail-harness'
import { first,jpeg,movie } from './fixtures/apple-live-photo-media'

const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {PostCreateForm} from './components/PostCreateForm'
import {PostEditForm} from './components/PostEditForm'
import {ReplyForm} from './components/ReplyForm'
import {SalonUploadForm} from './components/salon/SalonUploadForm'
const boards=[{id:'qa-board',name:'QA',slug:'forum'}]
const path=location.pathname
createRoot(document.getElementById('root')).render(path==='/reply'?<ReplyForm postId="qa-post"/>:
 path==='/text-reply'?<ReplyForm postId="qa-post" allowImageAttachments={false}/>:
 path==='/salon'?<SalonUploadForm options={{tours:[]}} watermarkText="QA" viewerId="drag-fixture"/>:
 path==='/edit'?<PostEditForm postId="qa-post" viewerId="drag-fixture" revision="2026-12-26T00:00:00.000Z" detailHref="/posts/qa-post" initialTitle="現有帖子" initialContent="原有正文" initialBoardId="qa-board" boards={boards} initialMedia={[]} initialTopics={[]}/>:
 <PostCreateForm userId="drag-fixture" author={{nickname:'Fixture'}} boards={boards} initialScheduleNow="2026-12-26T00:00:00.000Z" canScheduleNextDay={false} mobileWorkflow />)
`

type DragFile={name:string;type:string;bytes:number[]}

async function drop(page:Page,files:DragFile[],selector='form[data-image-drop-zone]',directory=false){
  return page.evaluate(({files,selector,directory})=>{
    const target=document.querySelector(selector)!
    const transfer=new DataTransfer()
    for(const file of files)transfer.items.add(new File([new Uint8Array(file.bytes)],file.name,{type:file.type}))
    const prototype=Object.getPrototypeOf(transfer.items[0])
    const previous=Object.getOwnPropertyDescriptor(prototype,'webkitGetAsEntry')
    if(directory)Object.defineProperty(prototype,'webkitGetAsEntry',{configurable:true,value:()=>({isDirectory:true})})
    try{
      target.dispatchEvent(new DragEvent('dragenter',{bubbles:true,cancelable:true,dataTransfer:transfer}))
      target.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}))
      return !target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}))
    }finally{
      if(directory){if(previous)Object.defineProperty(prototype,'webkitGetAsEntry',previous);else delete prototype.webkitGetAsEntry}
    }
  },{files,selector,directory})
}

test('actual desktop composers, reply and salon accept native DataTransfer files once; mobile and internal text stay unchanged', {
  skip:process.env.DESKTOP_IMAGE_DROP_BROWSER_QA!=='1',timeout:150_000,
},async()=>{
  const bundle=await buildFixtureBundle(entry),css=await productionCss()+bundle.css
  const png=await sharp({create:{width:90,height:60,channels:3,background:'#b18278'}}).png().toBuffer()
  const jpg=await sharp({create:{width:90,height:60,channels:3,background:'#4c636a'}}).jpeg().toBuffer()
  const a={name:'mystery.dat',type:'application/octet-stream',bytes:Array.from(png)}
  const b={name:'2.jpg',type:'image/jpeg',bytes:Array.from(jpg)}
  const invalid={name:'notes.txt',type:'text/plain',bytes:[65,66,67]}
  const video={name:'standalone.mov',type:'video/quicktime',bytes:[0,0,0,20,102,116,121,112,113,116,32,32,0,0,0,0,113,116,32,32]}
  const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
  const pairedStill=Buffer.concat([jpg.subarray(0,2),jpeg(first).subarray(2,-2),jpg.subarray(2)])
  const pairedClip=movie(first,false)
  const liveId='f60d70fc-46b2-4a43-a609-cf0b347601ea'
  for(const [name,provider] of [['chromium',chromium],['webkit',webkit]] as const){
    const browser=await provider.launch()
    try{
      const context=await browser.newContext({viewport:{width:1280,height:900}})
      let uploads=0,salonPosts=0,failImage=false,videoReserves=0
      const liveBodies:Buffer[]=[]
      const gifPosts:Array<{path:string;body:Buffer}>=[]
      let salonBody:Buffer|null=null
      await context.route('https://media.ecfc.fans/**',route=>route.fulfill({contentType:'image/gif',body:gif}))
      let hold:Promise<void>|null=null,release:()=>void=()=>{}
      await context.addInitScript({content:'globalThis.__name=target=>target;'})
      const server=createServer(async(req,res)=>{
        const url=new URL(req.url||'/', 'http://127.0.0.1')
        const chunks:Buffer[]=[]
        try{
          for await(const chunk of req)chunks.push(Buffer.from(chunk))
          const json=(value:unknown,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
          if(['/','/edit','/reply','/text-reply','/salon'].includes(url.pathname)){
            res.writeHead(200,{'Content-Type':'text/html'})
            res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id="root"></div></body></html>');return
          }
          if(url.pathname==='/api/posts/draft')return json({draft:null})
          if(url.pathname==='/api/media/post-video/upload'){
            if(req.method!=='GET')videoReserves++
            return json({enabled:true,maxBytes:2000000,maxCount:3,maxDurationSeconds:15})
          }
          if(url.pathname==='/api/media/live-photo'){
            if(req.method==='GET')return json({canManage:false})
            liveBodies.push(Buffer.concat(chunks))
            return json({asset:{id:liveId,status:'PROCESSING'}},202)
          }
          if(url.pathname==='/api/media/live-photo/'+liveId)return json({asset:{id:liveId,status:'READY'}})
          if(url.pathname==='/api/media/live-photo/'+liveId+'/cover'){res.writeHead(200,{'Content-Type':'image/jpeg'});res.end(jpg);return}
          if(url.pathname==='/api/uploads/content-image'&&req.method==='POST'){
            const count=++uploads
            if(hold)await hold
            if(failImage){failImage=false;return json({code:'UNSUPPORTED_FORMAT',message:'Fixture invalid image'},400)}
            return json({url:'/accepted-'+count+'.png'})
          }
          if(req.method==='POST'&&['/api/uploads/post-gif','/api/posts/qa-post/replies'].includes(url.pathname)){
            gifPosts.push({path:url.pathname,body:Buffer.concat(chunks)})
            return json({url:'https://media.ecfc.fans/media/content/drag-fixture/post-gif/1743b23b-5046-4435-9329-70a2d1e69029/motion-original.gif',mimeType:'image/gif'})
          }
          if(url.pathname==='/api/salon/posts'&&req.method==='POST'){
            salonPosts++;salonBody=Buffer.concat(chunks);return json({message:'Fixture rejection'},400)
          }
          if(url.pathname.startsWith('/accepted-')){res.writeHead(200,{'Content-Type':'image/png'});res.end(png);return}
          return json({ok:true,items:[],canManage:false})
        }catch{if(!res.headersSent)res.writeHead(500);res.end()}
      })
      await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
      const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port
      try {
      for(const path of ['/','/edit','/reply']){
        const page=await context.newPage()
        await page.goto(origin+path)
        await page.addScriptTag({content:bundle.js})
        await page.locator('form[data-image-drop-zone]').waitFor()
        if(path==='/')await page.locator('form[data-composer-ready=true]').waitFor()
        if(path==='/edit')await page.locator('fieldset[aria-label="帖子编辑"]:not([disabled])').waitFor()
        const start=uploads
        hold=new Promise<void>(resolve=>{release=resolve})
        assert.equal(await drop(page,[a,b]),true,name+' external file drop handled')
        await page.waitForFunction(()=>document.querySelector('.post-content-image-uploader [role=status]')!==null)
        await page.waitForFunction(()=>Array.from(document.querySelectorAll('form[data-image-drop-zone] button[type=submit]')).some((button)=>(button as HTMLButtonElement).disabled))
        release();hold=null
        await page.locator('.post-content-image-uploader img[alt*="已上传内容"]').last().waitFor()
        await page.waitForFunction(()=>document.querySelectorAll('.post-content-image-uploader img[alt*="已上传内容"]').length===2)
        assert.equal(uploads,start+2)
        assert.equal(await drop(page,[invalid]),true)
        await page.locator('.post-content-image-uploader [role=alert]').waitFor()
        assert.equal(uploads,start+2)
        assert.equal(await drop(page,[b],undefined,true),true)
        await page.getByText(/不支持拖入文件夹/).waitFor()
        assert.equal(await drop(page,Array.from({length:19},(_,i)=>({...b,name:'too-'+i+'.jpg'}))),true)
        await page.getByText(/一次最多拖入 18 个文件/).waitFor()
        assert.equal(uploads,start+2)
        const textAllowed=await page.evaluate(()=>{
          const t=new DataTransfer();t.setData('text/plain','internal text')
          return document.querySelector('form[data-image-drop-zone]')!.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:t}))
        })
        assert.equal(textAllowed,true)
        assert.equal(await drop(page,[b],'body'),true,'outside drop cannot navigate')
        assert.equal(uploads,start+2)
        assert.equal(await drop(page,[video]),true)
        await page.getByText('暂不支持直接上传视频，请选择照片或实况照片。',{exact:true}).waitFor()
        assert.equal(uploads,start+2,'standalone movie was not sent as an image')
        const expectedGifPath=path==='/reply'?'/api/posts/qa-post/replies':'/api/uploads/post-gif'
        const gifResponse=page.waitForResponse(response=>new URL(response.url()).pathname===expectedGifPath&&response.request().method()==='POST')
        await drop(page,[{name:'odd-name.dat',type:'application/octet-stream',bytes:Array.from(gif)}])
        assert.equal((await gifResponse).status(),200)
        assert.equal(gifPosts.at(-1)?.path,expectedGifPath)
        assert.ok(gifPosts.at(-1)?.body.includes(gif),'original animated GIF bytes retained')
        await page.waitForFunction(()=>document.querySelectorAll('.post-content-image-uploader img[alt*="已上传内容"]').length===3)
        if(path==='/'){
          const response=page.waitForResponse(resp=>new URL(resp.url()).pathname==='/api/media/live-photo'&&resp.request().method()==='POST')
          await drop(page,[{name:'still-random.jpg',type:'image/jpeg',bytes:Array.from(pairedStill)},{name:'clip-unrelated-name.mov',type:'video/quicktime',bytes:Array.from(pairedClip)}])
          assert.equal((await response).status(),202)
          await page.locator('.post-content-image-uploader .live-photo-surface img').waitFor()
          assert.equal(liveBodies.length,1)
          assert.ok(liveBodies[0].includes(pairedStill))
          assert.ok(liveBodies[0].includes(pairedClip))
          assert.equal(videoReserves,0,'paired MOV does not become an independent clip')
        }
        if(path==='/reply'){
          failImage=true
          await drop(page,[b])
          const failed=page.locator('.post-content-image-uploader article').filter({hasText:/上传失败/})
          await failed.waitFor()
          assert.equal(await page.locator('form button[type=submit]').isDisabled(),true)
          await failed.getByRole('button',{name:'删除',exact:true}).click()
          await failed.waitFor({state:'detached'})
        }
        await page.close()
      }
      const pure=await context.newPage()
      await pure.goto(origin+'/text-reply');await pure.addScriptTag({content:bundle.js})
      await pure.locator('form').waitFor()
      assert.equal(await pure.locator('form[data-image-drop-zone]').count(),0)
      assert.equal(await pure.locator('input[type=file]').count(),0)
      await pure.close()
      const salon=await context.newPage()
      await salon.goto(origin+'/salon');await salon.addScriptTag({content:bundle.js})
      await salon.locator('.salon-upload-submit button:not([disabled])').waitFor()
      await salon.locator('.salon-form-grid select').first().selectOption('TIME_TRAVEL')
      const start=uploads
      assert.equal(await drop(salon,[{...a,name:'messy.png'},b]),true)
      await salon.waitForFunction(()=>document.querySelectorAll('.salon-upload-previews figure').length===2)
      assert.equal(uploads,start)
      assert.equal(await drop(salon,[{...invalid,name:'fake.jpg',type:'image/jpeg'}]),true)
      await salon.getByText(/沙龙仅支持有效的/).waitFor()
      assert.equal(await drop(salon,Array.from({length:8},(_,i)=>({...b,name:'over-'+i+'.jpg'}))),true)
      await salon.getByRole('alert').waitFor()
      assert.equal(await salon.locator('.salon-upload-previews figure').count(),2)
      await salon.locator('.salon-upload-submit button').click()
      await salon.getByText('Fixture rejection',{exact:true}).waitFor()
      assert.equal(salonPosts,1)
      assert.ok((salonBody as Buffer|null)?.includes(jpg),'actual original JPEG bytes in loopback multipart')
      assert.ok((salonBody as Buffer|null)?.includes(png),'actual original PNG bytes in loopback multipart')
      assert.equal(await salon.locator('.salon-upload-previews figure').count(),2)
      await salon.close();await context.close()
      const mobile=await browser.newContext({viewport:{width:390,height:800},hasTouch:true})
      await mobile.route('http://drop-qa.test/**',route=>{
        const url=new URL(route.request().url())
        if(url.pathname==='/reply')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'})
        if(url.pathname==='/api/uploads/content-image')return route.fulfill({json:{url:'/accepted-mobile.png'}})
        if(url.pathname.startsWith('/accepted-'))return route.fulfill({contentType:'image/png',body:png})
        return route.fulfill({json:{items:[]}})
      })
      const mobilePage=await mobile.newPage()
      await mobilePage.goto('http://drop-qa.test/reply');await mobilePage.addScriptTag({content:bundle.js})
      await mobilePage.locator('form[data-image-drop-zone]').waitFor()
      assert.equal(await drop(mobilePage,[b]),false)
      assert.equal(await mobilePage.locator('.post-content-image-uploader img').count(),0)
      await mobilePage.locator('input[type=file]').first().setInputFiles({name:'picker.jpg',mimeType:'image/jpeg',buffer:jpg})
      await mobilePage.locator('.post-content-image-uploader img[alt*="已上传内容"]').waitFor()
      await mobile.close()
      }finally{release();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
    }finally{await browser.close()}
  }
})
