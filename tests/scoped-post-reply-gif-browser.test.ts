import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
test('actual post composer, forum reply and notification reply GIF selections use their respective fixed server routes',{skip:process.env.ECFC_SCOPED_CONTENT_GIF_BROWSER_QA!=='1',timeout:90000},async()=>{
 const bundle=await buildFixtureBundle([
 "import {createRoot} from 'react-dom/client'",
 "import {PostCreateForm} from './components/PostCreateForm'",
 "import {ReplyForm} from './components/ReplyForm'",
 "import {NotificationReplyComposer} from './components/NotificationReplyComposer'",
 "const node=location.pathname.includes('notification')?<NotificationReplyComposer rich postId='post-b' onCancel={()=>{}} onSubmit={()=>{}} />:location.pathname.includes('reply')?<ReplyForm postId='post-a' />:<PostCreateForm userId='test-user' author={{nickname:'Fixture'}} boards={[{id:'qa-board',name:'QA',slug:'forum'}]} initialScheduleNow='2026-12-07T12:00:00.000Z' canScheduleNextDay={false} />",
 "createRoot(document.getElementById('root')).render(node)"
 ].join('\n'))
 const browser=await chromium.launch()
 try{
  const context=await browser.newContext({viewport:{width:1280,height:760}})
  const posted:string[]=[]
  await context.route('http://localhost:19473/**',route=>{
    const req=route.request(),url=new URL(req.url())
    if(['/', '/posts/new','/reply','/notification'].includes(url.pathname))return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'})
    if(url.pathname==='/api/posts/draft')return route.fulfill({json:{draft:null}})
    if(url.pathname==='/api/media/post-video/upload')return route.fulfill({json:{enabled:true,maxBytes:2000000,maxCount:3,maxDurationSeconds:15}})
    if(req.method()==='POST'&&['/api/uploads/post-gif','/api/posts/post-a/replies','/api/posts/post-b/replies'].includes(url.pathname)){
      assert.ok(req.postDataBuffer()?.includes(gif),'actual original GIF bytes in multipart')
      posted.push(url.pathname)
      return route.fulfill({json:{url:'https://media.ecfc.fans/media/content/test-user/post-gif/1743b23b-5046-4435-9329-70a2d1e69029/motion-original.gif',mimeType:'image/gif'}})
    }
    if(req.method()==='POST'&&url.pathname==='/api/uploads/content-image'){posted.push('unexpected-generic-GIF');return route.fulfill({status:403})}
    return route.fulfill({json:{ok:true,items:[],canManage:false}})
  })
  await context.route('https://media.ecfc.fans/**',route=>route.fulfill({contentType:'image/gif',body:gif}))
  for(const [path,expected] of [['/posts/new','/api/uploads/post-gif'],['/reply','/api/posts/post-a/replies'],['/notification','/api/posts/post-b/replies']]){
    const page=await context.newPage()
    await page.goto('http://localhost:19473'+path)
    await page.addScriptTag({content:bundle.js})
    const picker=page.locator('input[type=file][accept*="image"]').first()
    await picker.waitFor({state:'attached'})
    const response=page.waitForResponse(resp=>new URL(resp.url()).pathname===expected&&resp.request().method()==='POST')
    await picker.setInputFiles({name:path==='/notification'?'wrong-name.jpg':'fixture.gif',mimeType:path==='/notification'?'image/jpeg':'image/gif',buffer:gif})
    assert.equal((await response).status(),200)
    await page.close()
  }
  assert.deepEqual(posted,['/api/uploads/post-gif','/api/posts/post-a/replies','/api/posts/post-b/replies'])
 }finally{await browser.close()}
})
