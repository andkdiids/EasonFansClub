import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Page } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const enabled = process.env.GUESS_SONG_LAYOUT_BROWSER_QA === '1'
const entry = [
  "import { createElement } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { GuessSongGame } from './app/entertainment/guess-song/GuessSongGame'",
  "createRoot(document.getElementById('root')).render(createElement(GuessSongGame,{initialSessionId:'layout-qa',preparedPlayback:true}))",
].join('\n')

function geometry(page: Page) {
  return page.evaluate(`(() => {
    function box(selector) {
      const e = document.querySelector(selector);
      if (!e) throw new Error('missing ' + selector);
      const r = e.getBoundingClientRect();
      return { x:r.x, y:r.y, width:r.width, height:r.height, bottom:r.bottom };
    }
    return {
      viewport:innerWidth, scrollWidth:document.documentElement.scrollWidth,
      title:box('.guess-play-header'), cassette:box('[data-testid="cassette-player"]'),
      answer:box('.guess-answer-zone'), confirm:box('.guess-confirm-button'),
      exit:box('.game-exit-button'), pause:box('.game-pause-button'),
      stats:[...document.querySelectorAll('.guess-play-header dl div')].map(e=>({visible:getComputedStyle(e).display!=='none',height:e.getBoundingClientRect().height})),
    };
  })()`) as Promise<{
    viewport:number;scrollWidth:number;title:DOMRect; cassette:DOMRect;answer:DOMRect;confirm:DOMRect;exit:DOMRect;pause:DOMRect;
    stats:Array<{visible:boolean;height:number}>
  }>
}

test('Listen layout retains one cassette, all HUD stats and accessible controls across responsive themes', { skip: !enabled, timeout: 180_000 }, async () => {
  const repo=process.cwd()
  const temp=mkdtempSync(join(tmpdir(),'ecfc-listen-layout-qa-'))
  try {
    const cssPath=join(temp,'globals.css')
    execFileSync(process.execPath,[join(repo,'node_modules/tailwindcss/lib/cli.js'),'-i',join(repo,'app/globals.css'),'-o',cssPath,
      '--content',[join(repo,'app/entertainment/guess-song/GuessSongGame.tsx'),join(repo,'components/games/ConfirmedGameScore.tsx')].join(',')],{cwd:repo,stdio:'ignore'})
    const baseCss=readFileSync(cssPath,'utf8')
    const fixture=await buildFixtureBundle(entry)
    const cases=[
      {engine:chromium,width:320,height:640,theme:'midnight'},
      {engine:chromium,width:390,height:844,theme:'midnight'},
      {engine:webkit,width:390,height:844,theme:'day'},
      {engine:chromium,width:1280,height:900,theme:'day'},
      {engine:chromium,width:1280,height:900,theme:'midnight'},
    ] as const
    for (const view of cases) {
      const browser=await view.engine.launch()
      try {
        for (const mode of ['CHOICE','INPUT'] as const) {
          const context=await browser.newContext({ viewport:{width:view.width,height:view.height},hasTouch:view.width<500,isMobile:view.width<500,
            colorScheme:view.theme==='day'?'light':'dark' })
          try {
            const origin='http://listen-layout.test',api='/api/entertainment/guess-song/sessions/layout-qa'
            const question={answerMode:mode,publicId:'layout-q',questionAttemptToken:'layout-attempt',position:8,playbackDurationSeconds:5,maxPlayCount:5,playCount:1,remainingPlayCount:4,
              options:[{key:'a',label:'爱是一本书'},{key:'b',label:'葡萄成熟时'},{key:'c',label:'一个灵魂的独白'},{key:'d',label:'每一个明天'}],
              answerAvailableAt:new Date().toISOString(),answerDeadlineAt:new Date(Date.now()+120_000).toISOString()}
            const session={id:'layout-qa',mode:mode==='INPUT'?'EXPERT':'EASY',modeLabel:mode==='INPUT'?'专家':'简单',status:'IN_PROGRESS',riskScore:0,isValid:true,
              clientSessionToken:'layout-fixture',score:9999,correctCount:7,wrongCount:1,currentStreak:4,maxStreak:4,livesRemaining:2,maxWrongCount:3,totalPlayCount:8,currentPosition:8,totalQuestions:null,
              expiresAt:new Date(Date.now()+120_000).toISOString(),pausedAt:null,completedAt:null,question}
            await context.route(origin+'/**',async route=>{
              const pathname=new URL(route.request().url()).pathname
              if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="zh-CN" data-theme="'+view.theme+'"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div class="games-route-root" id="root"></div></body></html>'})
              if(pathname===api)return route.fulfill({json:{ok:true,data:session,error:null}})
              if(pathname===api+'/play')return route.fulfill({json:{ok:true,data:{requestKey:'layout-prepare',audioUrl:origin+'/tone.wav',expiresAt:session.expiresAt},error:null}})
              if(pathname==='/api/entertainment/guess-song/search')return route.fulfill({json:{ok:true,data:{candidates:[{title:'葡萄成熟时',artist:'陈奕迅',albumTitle:'测试专辑'}]},error:null}})
              return route.fulfill({status:404,body:''})
            })
            const page=await context.newPage()
            const mount=async()=>{await page.goto(origin+'/');await page.addStyleTag({content:baseCss});await page.addStyleTag({content:fixture.css});await page.addScriptTag({content:fixture.js});await page.getByTestId('cassette-player').waitFor()}
            await mount()
            const answer=mode==='INPUT'?page.locator('.guess-answer-input input'):page.getByTestId('answer-grid')
            await answer.waitFor()
            // Wait for the existing entrance animation before geometric assertions.
            await page.locator('.guess-play-shell').evaluate(async el=>{await Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{})))})
            const m=await geometry(page)
            assert.equal(m.scrollWidth,m.viewport,'no horizontal overflow at '+view.width)
            assert.equal(await page.getByTestId('cassette-player').count(),1)
            assert.equal(m.stats.length,4);assert.ok(m.stats.every(x=>x.visible&&x.height>0))
            assert.ok(Math.abs(m.exit.y-m.pause.y)<2);assert.ok(m.exit.height>=44&&m.pause.height>=44)
            assert.ok(m.exit.x>=0&&m.pause.x+m.pause.width<=view.width+1)
            assert.ok(m.cassette.width<= (view.width<500?326:420)+1)
            assert.ok(m.confirm.bottom<=view.height+2,'confirmation accessible without scrolling before suggestions')
            if(mode==='CHOICE')await answer.locator('button').first().click()
            else {await answer.fill('葡萄成熟时');await page.getByRole('listbox').waitFor();await page.getByRole('listbox').locator('button').first().click()}
            assert.ok(await page.locator('.guess-confirm-button').isEnabled())
            for(const control of ['.game-pause-button','.game-exit-button']){
              await page.locator(control).click();const dialog=page.getByRole('dialog');await dialog.waitFor();await dialog.locator('button').first().click();await dialog.waitFor({state:'hidden'})
            }
            question.answerDeadlineAt=new Date(Date.now()+4800).toISOString();await mount()
            const timer=page.locator('.guess-play-header dd.lastSeconds');await timer.waitFor({timeout:3500})
            const color=await timer.evaluate(el=>getComputedStyle(el).color)
            const expected=await timer.evaluate(el=>{const tmp=document.createElement('span');tmp.style.color='var(--danger,#b91c1c)';el.appendChild(tmp);const c=getComputedStyle(tmp).color;tmp.remove();return c})
            assert.equal(color,expected,'last-five-second danger color preserved')
          } finally {await context.close()}
        }
      } finally {await browser.close()}
    }
  } finally {rmSync(join(temp,'globals.css'),{force:true});rmdirSync(temp)}
})
