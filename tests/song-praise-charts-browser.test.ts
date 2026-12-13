import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const run = promisify(execFile)
const evidence = process.env.RATING_BROWSER_EVIDENCE || 'artifacts/.cache/song-praise-browser'
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><rect width="180" height="180" fill="#6b819e"/><path d="M0 170L100 5L151 165Z" fill="#27364e"/><circle cx="127" cy="70" r="25" fill="#c4cdd8"/></svg>'
const entry = `
 import { createRoot } from 'react-dom/client'
 import { RatingRankingList } from './components/ratings/RatingRankingList'
 import { PersonalRankingManager } from './components/ratings/PersonalRankingManager'
 import { RatingChartNavigation, RatingChartViewport } from './components/ratings/RatingChartMotion'
 import { RatingComposer } from './components/ratings/RatingComposer'
 const routes=['/ratings?type=songs','/ratings?type=albums','/ratings?view=personal&type=songs','/ratings?view=personal&type=albums']
 const q=new URLSearchParams(location.search)
 const view=q.get('view')==='personal'?1:0
 const target=q.get('type')==='albums'?1:0
 const noun=target===0?'歌曲':'专辑'
 const stats={ratingCount:8,ratingScoreTotal:64,averageScore:8,reviewCount:2}
 const items=Array.from({length:30},(_,i)=>({id:'work-'+(i+1),target:target?'album':'song',title:noun+' '+(i+1),artist:'测试歌手',releaseYear:2004,languageLabel:'粤语',albumId:'album-1',albumName:'所属专辑',coverUrl:null,fallbackCoverUrl:null,...stats}))
 const root=createRoot(document.getElementById('root'))
 if(location.pathname==='/ratings/score-qa')root.render(<main className="mx-auto max-w-5xl p-4"><RatingComposer target="song" targetId="score-qa" myRating={null} myReview={null} stats={stats}/></main>)
 else root.render(<main className="mx-auto max-w-5xl p-4"><h1 className="mb-4 text-3xl font-bold">歌·颂</h1>
  <RatingChartNavigation view={view} target={target} primary={[{label:'公开榜单',href:routes[target]},{label:'个人榜单',href:routes[2+target]}]}
      secondary={[{label:'单曲榜单',href:routes[view*2]},{label:'专辑榜单',href:routes[view*2+1]}]}/>
  <RatingChartViewport index={view*2+target} routeKey={location.search} adjacent={routes}>
   {view===1?<PersonalRankingManager viewerKey="ratings-qa" authenticated type={target?'ALBUM':'SONG'}/>:
   <RatingRankingList items={items} target={target?'album':'song'} language="ALL" query="" page={1} pageSize={30} total={30} totalPages={1}/>}
  </RatingChartViewport></main>)
`

async function fixture() {
  await mkdir(evidence,{recursive:true})
  const out=join(evidence,'tailwind.css')
  await run(process.execPath,['node_modules/tailwindcss/lib/cli.js','-i','app/globals.css','-o',out,'--content','app/ratings/**/*.tsx,components/ratings/*.tsx'])
  const b=await buildFixtureBundle(entry)
  const css=(await readFile(out,'utf8'))+'\n'+b.css.replace(/:global[(]([^)]*)[)]/g,'$1')
  return {css,js:b.js}
}

test('four charts, CD case, touch seeking and verified rating feedback through real client components', {
  skip: process.env.RATING_CHART_BROWSER_TESTS !== '1', timeout: 90_000,
}, async () => {
  const {css,js}=await fixture()
  for(const [engine,width] of [[chromium,1440],[webkit,390]] as const){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width,height:900},hasTouch:width<500,isMobile:width<500,recordVideo:{dir:join(evidence,'video')}})
      const name=engine.name()+'-'+width
      let albumLoads=0,privateLoads=0,postAttempts=0
      await context.route('https://ratings-qa.test/ratings**',route=>route.fulfill({
        contentType:'text/html',
        body:'<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script src="/chart-bundle.js" defer></script>',
      }))
      await context.route('**/chart-bundle.js',route=>route.fulfill({contentType:'text/javascript',body:js}))
      await context.route('**/easmusic/album-cover-placeholder.svg',route=>route.fulfill({contentType:'image/svg+xml',body:svg}))
      await context.route('**/api/ratings/albums/*',route=>{
        albumLoads++
        const id=route.request().url().split('/').at(-1)
        return route.fulfill({json:{target:'album',album:{id,name:'专辑曲目册',artist:'测试歌手',releaseYear:2004,languageLabel:'粤语',songs:[{id:'track',title:'测试曲目',trackNumber:1,averageScore:8}]}}})
      })
      await context.route('**/api/ratings/personal-ranking?*',route=>{
        privateLoads++
        const type=new URL(route.request().url()).searchParams.get('type')
        return route.fulfill({json:{id:'personal',type,limit:type==='ALBUM'?10:27,revision:1,
          items:[{id:'own-1',targetId:'own-track',albumId:'album-1',albumName:'我的专辑',position:1,note:null,title:'自选作品',artist:'测试歌手',releaseYear:2004,languageLabel:'粤语',coverUrl:null,fallbackCoverUrl:null,publicCommentCount:0}]}})
      })
      await context.route('**/api/ratings/songs/score-qa',route=>{
        postAttempts++
        assert.equal(route.request().method(),'POST')
        assert.equal((route.request().postDataJSON() as {score:number}).score,7)
        return postAttempts===1?route.fulfill({status:503,json:{message:'测试：暂未保存'}}):route.fulfill({status:201,json:{rating:{score:7}}})
      })
      const page=await context.newPage()
      const path='https://ratings-qa.test/ratings'
      await page.goto(path+'?type=songs')
      await page.getByRole('link',{name:'歌曲 1',exact:true}).waitFor()
      await page.screenshot({path:join(evidence,name+'-public-songs.png')})
      await page.getByRole('button',{name:'打开《所属专辑》唱片盒'}).first().click()
      const dialog=page.getByRole('dialog')
      await dialog.getByRole('link',{name:/测试曲目/}).waitFor()
      assert.equal(albumLoads,1)
      await dialog.getByRole('button',{name:'合上唱片盒'}).click()
      await dialog.waitFor({state:'hidden'})
      await page.goto(path+'?type=albums')
      const shelf=page.getByRole('region',{name:'专辑唱片架',exact:true})
      const stage=shelf.locator('[data-dragging]')
      await stage.locator('[data-front=true]').waitFor()
      assert.equal(albumLoads,1,'scroll or mount must not fetch any album detail')
      assert.ok(await stage.locator('[data-slot]').count()<10,'only nearby albums may use DOM')
      await page.screenshot({path:join(evidence,name+'-public-albums.png')})
      if(width>500){
        const b=await stage.boundingBox();assert.ok(b)
        const x=b.x+b.width*.28,y=b.y+b.height*.45
        await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x-80,y,{steps:7})
        await shelf.locator('[data-dragging=true]').waitFor()
        await page.mouse.up()
        await stage.locator('[data-front=true][data-slot="1"]').waitFor()
      }else{
        await page.getByRole('button',{name:'下一张唱片'}).tap()
      }
      await stage.locator('[data-front=true]').click()
      await stage.locator('[data-front=true][data-extracted=true]').waitFor()
      await stage.locator('[data-front=true]').click()
      await page.getByRole('link',{name:/测试曲目/}).waitFor()
      assert.equal(albumLoads,2)
      await shelf.evaluate((element) => Promise.all(element.getAnimations({subtree:true}).map((animation) => animation.finished.catch(() => undefined))))
      await page.screenshot({path:join(evidence,name+'-case-open.png')})
      await page.getByRole('button',{name:'合上唱片盒'}).click()
      await stage.locator('[data-front=true][data-extracted=false]').waitFor()
      await page.goto(path+'?view=personal&type=songs')
      await page.getByRole('link',{name:'自选作品'}).waitFor()
      await page.screenshot({path:join(evidence,name+'-personal-songs.png')})
      await page.goto(path+'?view=personal&type=albums')
      await page.getByRole('region',{name:'个人专辑唱片架'}).waitFor()
      await page.screenshot({path:join(evidence,name+'-personal-albums.png')})
      assert.equal(privateLoads,2)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
      await page.evaluate(()=>document.documentElement.dataset.theme='midnight')
      await page.screenshot({path:join(evidence,name+'-personal-albums-dark.png')})
      await page.goto(path+'/score-qa')
      await page.getByRole('radio',{name:'7分',exact:true}).click()
      await page.getByRole('button',{name:'提交评分'}).click()
      await page.getByRole('alert').filter({hasText:'暂未保存'}).waitFor()
      assert.equal(await page.getByRole('radio',{name:'7分',exact:true}).getAttribute('aria-checked'),'true')
      await page.getByRole('button',{name:'提交评分'}).click()
      await page.getByRole('status').filter({hasText:'评分已提交'}).waitFor()
      assert.equal(postAttempts,2)
      await context.close()
    } finally {await browser.close()}
  }
})
