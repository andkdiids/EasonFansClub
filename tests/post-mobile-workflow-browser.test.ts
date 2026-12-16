import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { first, jpeg, movie } from './fixtures/apple-live-photo-media'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const fixture = [
  "import { createRoot } from 'react-dom/client'",
  "import { PostCreateForm } from './components/PostCreateForm'",
  "import { PostEditForm } from './components/PostEditForm'",
  "const boards=[{id:'qa-board',name:'测试板块',slug:'forum'}]",
  "const form=location.pathname.endsWith('/edit') ? <PostEditForm mobileWorkflow postId='qa-edit' viewerId='test-user' revision='2026-12-14T04:00:00.000Z' detailHref='/posts/qa-edit' initialTitle='原有标题' initialContent='原有正文' initialBoardId='qa-board' boards={boards} initialMedia={[{id:'m1',url:'/existing-1.jpg',broken:false}]} initialTopics={[]} /> : <PostCreateForm mobileWorkflow userId='test-user' author={{nickname:'测试作者'}} boards={boards} initialScheduleNow='2026-12-07T12:00:00.000Z' canScheduleNextDay={false} />",
  "createRoot(document.getElementById('root')).render(<main className='post-composer-page'>{form}</main>)",
].join('\n')

test('the actual Web form implements mobile steps without remounting or losing media, and preserves desktop', {
  skip:process.env.PROFILE_QA !== '1', timeout:150_000,
},async ()=>{
  const bundle=await buildFixtureBundle(fixture), css=await productionCss()
  const original=await sharp({create:{width:64,height:48,channels:3,background:'#7e845a'}}).jpeg().toBuffer()
  const origin='http://localhost:19473'
  const liveId='f60d70fc-46b2-4a43-a609-cf0b347601ea'
  const knownStill=Buffer.concat([original.subarray(0,2),jpeg(first).subarray(2,-2),original.subarray(2)])
  for(const [engine,width] of [[chromium,390],[webkit,375],[chromium,1280]] as const){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width,height:844}})
      const shell=(routePath:string)=>context.route(origin+routePath,route=>route.fulfill({contentType:'text/html',
        body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>'+css+'\n'+bundle.css+'</style><div id="root"></div>'}))
      await shell('/posts/new')
      await shell('/posts/qa-edit/edit')
      let uploads=0, submissions=0, liveUploads=0
      let finishUpload!: () => void
      const uploadGate = new Promise<void>(resolve => { finishUpload = resolve })
      await context.route('**/api/posts/draft',route=>{
        if(route.request().method()==='GET')return route.fulfill({json:{draft:null}})
        return route.fulfill({json:{draft:{...route.request().postDataJSON(),id:'qa-draft',version:1,updatedAt:'2026-12-07T12:00:01Z'}}})
      })
      await context.route('**/api/posts',route=>{submissions++;return route.fulfill({status:500})})
      await context.route('**/api/uploads/content-image',async route=>{uploads++;await uploadGate;return route.fulfill({json:{url:'/uploaded-1.jpg'}})})
      await context.route('**/*.jpg',route=>route.fulfill({contentType:'image/jpeg',body:original}))
      await context.route('**/api/media/live-photo',route=>{liveUploads++;return route.fulfill({status:202,json:{asset:{id:liveId,status:'PROCESSING'}}})})
      await context.route('**/api/media/live-photo/'+liveId,route=>route.fulfill({json:{asset:{id:liveId,status:'READY'}}}))
      await context.route('**/api/media/live-photo/'+liveId+'/cover',route=>route.fulfill({contentType:'image/jpeg',body:original}))
      await context.route('**/api/media/post-video/upload**',route=>route.fulfill({json:{enabled:true,maxBytes:2_000_000,maxCount:3,maxDurationSeconds:15}}))
      const page=await context.newPage()
      page.setDefaultTimeout(12_000)
      const mount=async(path:string)=>{await page.goto(origin+path);await page.addScriptTag({content:bundle.js})}
      await mount('/posts/new')
      const title=page.getByPlaceholder('请输入帖子标题')
      if(width>767){
        await title.waitFor()
        assert.equal(await page.getByRole('heading',{name:'选择媒体',exact:true}).count(),0)
        assert.equal(await page.locator('.workflow-action-bar').count(),0)
        assert.equal(await page.getByRole('region',{name:'所选媒体预览'}).count(),0)
        await page.getByRole('button',{name:'预览',exact:true}).waitFor()
        await context.close()
        continue
      }
      const mediaPicker=page.getByRole('button',{name:'选择图片/视频',exact:true})
      const next=(name:RegExp)=>page.getByRole('button',{name})
      await page.getByRole('heading',{name:'选择媒体',exact:true}).waitFor()
      await title.waitFor({state:'hidden'})
      await next(/^下一步 · 写正文$/).click()
      await title.fill('带回原来的标题')
      const editor=page.locator('[contenteditable="true"]').first()
      await editor.fill('保留这段正文，并选择一张照片。')
      await page.locator('.rich-text-toolbar').waitFor({state:'hidden'})
      await page.getByRole('button',{name:'文字格式',exact:true}).click()
      await page.locator('.rich-text-toolbar').waitFor()
      await page.getByRole('button',{name:'文字格式',exact:true}).click()
      await page.getByRole('button',{name:'返回上一步'}).click()
      await page.getByRole('heading',{name:'选择媒体',exact:true}).waitFor()
      const chooser=page.waitForEvent('filechooser')
      await mediaPicker.click()
      const uploading = page.waitForRequest(request=>request.url().endsWith('/api/uploads/content-image'))
      await (await chooser).setFiles({name:'photo.jpg',mimeType:'image/jpeg',buffer:original})
      await uploading
      await next(/^下一步$/).click()
      await page.getByRole('heading',{name:'编辑媒体',exact:true}).waitFor()
      await title.waitFor({state:'hidden'})
      await next(/^下一步$/).click()
      await page.getByRole('button',{name:'查看媒体状态',exact:true}).waitFor()
      finishUpload()
      assert.equal(await title.inputValue(),'带回原来的标题')
      assert.equal(await editor.innerText(),'保留这段正文，并选择一张照片。')
      const addFromCompose = page.waitForEvent('filechooser')
      await page.getByRole('button',{name:'＋添加媒体',exact:true}).click()
      await (await addFromCompose).setFiles([
        {name:'native-live.jpg',mimeType:'image/jpeg',buffer:knownStill},
        {name:'paired.mov',mimeType:'video/quicktime',buffer:movie(first,false)},
      ])
      await page.getByAltText('已上传实况照片，点击 LIVE 可预览').waitFor()
      await next(/^下一步$/).click()
      await next(/^下一步$/).click()
      const orderedDraft = page.waitForResponse(response => {
        if (!response.ok() || !response.url().endsWith('/api/posts/draft') || response.request().method() !== 'PUT') return false
        const urls = response.request().postDataJSON().imageUrls
        return Array.isArray(urls) && urls[0] === '[[live-photo:' + liveId + ']]'
      })
      await page.getByRole('button',{name:'前移第 2 项媒体'}).click()
      await orderedDraft
      assert.equal(liveUploads,1)
      const editTile=page.getByRole('button',{name:'编辑第 1 项媒体'})
      await editTile.click()
      await page.getByAltText('已上传内容，拖拽可调整顺序').waitFor()
      await page.getByRole('heading',{name:'编辑媒体',exact:true}).waitFor()
      const stage=page.getByRole('region',{name:'所选媒体预览'})
      await stage.locator('[data-media-kind="live"]').waitFor()
      assert.equal(await stage.locator('video').count(),0,'entering edit does not start playback')
      await stage.getByRole('button',{name:'播放实况'}).click()
      const player=stage.locator('video')
      await player.waitFor()
      assert.equal(await player.evaluate(node=>node instanceof HTMLVideoElement && node.muted),true)
      await stage.getByRole('button',{name:'下一项媒体',exact:true}).click()
      await stage.locator('[data-media-kind="photo"]').waitFor()
      assert.equal(await stage.locator('video').count(),0,'switching selection removes the player')
      const frame=await stage.locator('[data-media-kind="photo"]').boundingBox()
      assert.ok(frame)
      await page.mouse.move(frame.x+frame.width/3,frame.y+frame.height/2)
      await page.mouse.down()
      await page.mouse.move(frame.x+frame.width*2/3,frame.y+frame.height/2,{steps:5})
      await page.mouse.up()
      await stage.locator('[data-media-kind="live"]').waitFor()
      await stage.getByRole('button',{name:'定位编辑'}).click()
      await page.waitForFunction(id=>document.activeElement?.getAttribute('data-workflow-media-key')==='photo:[[live-photo:' + id + ']]',liveId)
      await page.getByRole('button',{name:'移除第 1 项媒体'}).click()
      await page.getByAltText('已上传实况照片，点击 LIVE 可预览').waitFor({state:'detached'})
      await page.getByRole('button',{name:'返回上一步'}).click()
      await page.getByRole('link',{name:'关闭',exact:true}).click()
      await page.getByRole('dialog',{name:'离开发布器？'}).getByRole('button',{name:'继续编辑'}).click()
      await next(/^下一步$/).click()
      await next(/^下一步$/).click()
      const pinned=await page.locator('.workflow-action-bar').evaluate(el=>{
        const bounds=el.getBoundingClientRect()
        return getComputedStyle(el).position==='fixed' && Math.abs(bounds.bottom-innerHeight)<2
      })
      assert.equal(pinned,true)
      await page.getByRole('button',{name:'预览',exact:true}).click()
      await page.getByRole('button',{name:'返回编辑',exact:true}).click()
      assert.equal(await title.inputValue(),'带回原来的标题')
      assert.equal(await uploads,1)
      assert.equal(submissions,0)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)

      await mount('/posts/qa-edit/edit')
      await page.getByRole('heading',{name:'编辑帖子',exact:true}).waitFor()
      await title.fill('不要丢掉编辑标题')
      await editTile.click()
      await page.getByRole('heading',{name:'编辑媒体',exact:true}).waitFor()
      await page.locator('#edit-photos img[src*="existing-1.jpg"]').waitFor()
      await next(/^下一步$/).click()
      assert.equal(await title.inputValue(),'不要丢掉编辑标题')
      assert.equal(await uploads,1,'existing media is not reuploaded through the step transition')
      await page.getByRole('button',{name:'保存修改',exact:true}).waitFor()
      await context.close()
    }finally{await browser.close()}
  }
})