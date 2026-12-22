import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const qaPort = process.env.GUESS_SONG_PREPARATION_QA_PORT ?? '33426'
assert.match(qaPort, /^33[4-9]\d{2}$/)
const allowedDatabase = 'mysql://root:local_guess_song_qa_463553f4@127.0.0.1:' + qaPort + '/ecfc_guess_song_qa'
const enabled = process.env.GUESS_SONG_ROUTE_BROWSER_QA === '1'

test('native browser audio, real Guess Song API routes and isolated MySQL agree on opening the clock', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.equal(process.env.DATABASE_URL, allowedDatabase)
  // Next normally installs this in the server bootstrap before loading routes.
  const globals = globalThis as typeof globalThis & { AsyncLocalStorage?: typeof AsyncLocalStorage }
  globals.AsyncLocalStorage ??= AsyncLocalStorage
  const secret = 'isolated-listen-browser-only-q7DbMFW2'
  process.env.JWT_SECRET = secret
  process.env.AUTH_SECRET = secret
  process.env.GUESS_SONG_PREPARED_PLAYBACK = '1'
  process.env.GUESS_SONG_SINGLE_GET_AUDIO = '1'
  process.env.GUESS_SONG_MEDIA_GATEWAY_ENABLED = 'false'
  process.env.TENCENT_COS_SECRET_ID = 'isolated-listen-id'
  process.env.TENCENT_COS_SECRET_KEY = 'isolated-listen-key'
  process.env.TENCENT_COS_BUCKET = 'ecfc-listen-fixture-1250000000'
  process.env.TENCENT_COS_REGION = 'ap-guangzhou'
  process.env.TENCENT_COS_AUDIO_PREFIX = 'listen-fixture'
  const { getFfmpegPath } = await import('../lib/guess-song-audio')
  const stallMidstream = process.env.GUESS_SONG_QA_MIDSTREAM_STALL === '1'
  const manualPause = process.env.GUESS_SONG_QA_MANUAL_PAUSE === '1'
  const waitAckTimeout = process.env.GUESS_SONG_QA_WAIT_ACK_TIMEOUT === '1'
  const staleWaitAck = process.env.GUESS_SONG_QA_STALE_WAIT_ACK === '1'
  assert.ok(!(stallMidstream && manualPause))
  const recoveryEnabled = manualPause || (stallMidstream && process.env.GUESS_SONG_QA_LEGACY_STALL_BASELINE !== '1')
  process.env.GUESS_SONG_BUFFER_RECOVERY = recoveryEnabled ? '1' : '0'
  const tone = execFileSync(getFfmpegPath(), ['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','5','-b:a',stallMidstream ? '320k' : '64k','-f','mp3','pipe:1'], { timeout: 12_000, windowsHide: true })
  const { prisma } = await import('../lib/prisma')
  const { createSessionToken, authCookieName } = await import('../lib/auth')
  const { issueQuestionAttemptToken } = await import('../lib/guess-song-risk')
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external')
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external')
  const { NextRequest } = await import('next/server')
  const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store')
  const restoreRoute = await import('../app/api/entertainment/guess-song/sessions/[sessionId]/route')
  const playRoute = await import('../app/api/entertainment/guess-song/sessions/[sessionId]/play/route')
  const audioRoute = await import('../app/api/entertainment/guess-song/sessions/[sessionId]/audio/route')
  const id = 'browser-listen-qa-' + randomUUID()
  const userId = id + '-user', clipId = id + '-clip', qid = id + '-question'
  const apiPath = '/api/entertainment/guess-song/sessions/' + id
  const params = { params: Promise.resolve({ sessionId: id }) }
  const fetchOriginal = globalThis.fetch
  let allowMedia!: () => void
  const firstData = new Promise<void>(resolve => { allowMedia = resolve })
  let finishMedia!: () => void
  const lastData = new Promise<void>(resolve => { finishMedia = resolve })
  let playableFetches = 0
  let routeTiming = ''
  let delayedWaitAckReleased = false
  let syncArrivedBeforeWaitAck = false
  let bufferSyncRequests = 0
  const routeErrors: unknown[] = []
  const audioRequests: {method?: string; range?: string; status: number; sessionCookie: boolean}[] = []
  globalThis.fetch = async (input, init) => {
    const upstream = new URL(input instanceof Request ? input.url : String(input))
    assert.equal(upstream.hostname, 'ecfc-listen-fixture-1250000000.cos.ap-guangzhou.myqcloud.com')
    assert.equal(init?.method, 'GET')
    const r = /^bytes=(\d+)-(\d*)$/.exec(new Headers(init?.headers).get('range') || '')
    const start = r ? Number(r[1]) : 0
    const end = r?.[2] ? Math.min(tone.length - 1,Number(r[2])) : tone.length - 1
    if (start > end) return new Response(null, { status:416, headers:{'Content-Range':'bytes */' + tone.length} })
    const playable = !r || start > 0 || end > 1
    const bytes = new Uint8Array(tone.subarray(start,end+1))
    if (playable) playableFetches++
    let cancelled = false
    const body = playable ? new ReadableStream<Uint8Array>({
      start(controller) {
        void (async () => {
        await firstData
        if (cancelled) return
        if (stallMidstream && start === 0 && bytes.length > 1_000) {
          const splitAt = Math.floor(bytes.length * 0.48)
          controller.enqueue(bytes.subarray(0, splitAt))
          await lastData
          if (cancelled) return
          controller.enqueue(bytes.subarray(splitAt))
        } else {
          controller.enqueue(bytes)
        }
        controller.close()
        })().catch(error => { if (!cancelled) controller.error(error) })
      },
      cancel() { cancelled = true },
    }) : bytes
    return new Response(body, { status:r?206:200, headers:{
      'Content-Type':'audio/mpeg','Content-Length':String(bytes.length),
      ...(r?{'Content-Range':'bytes '+start+'-'+end+'/'+tone.length}:{}),
    } })
  }
  let origin = ''
  let fixtureCookie = ''
  const server = createServer(async (req, res) => {
    try {
      const path = (req.url || '/').split('?')[0]
      if (path === '/fixture-login' && fixtureCookie) {
        res.writeHead(303, {'Set-Cookie': fixtureCookie, Location: '/'}).end(); return
      }
      if (path === '/') { res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end('<meta charset=utf-8><div id=root></div>'); return }
      if (![apiPath,apiPath+'/play',apiPath+'/audio'].includes(path)) { res.writeHead(404).end(); return }
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      const phase = path.endsWith('/play') ? JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}').phase : null
      if (phase === 'buffer-sync') {
        bufferSyncRequests++
        if (process.env.GUESS_SONG_QA_LATE_WAIT_ACK === '1') {
          syncArrivedBeforeWaitAck = !delayedWaitAckReleased
          if (!waitAckTimeout) assert.ok(delayedWaitAckReleased, 'buffer sync must wait for an accepted acknowledgement')
        }
      }
      const headers = new Headers(req.headers as Record<string,string>)
      const request = new NextRequest(origin + req.url,{method:req.method,headers,...(req.method==='POST'?{body:Buffer.concat(chunks).toString('utf8')}: {})})
      const context = createRequestStoreForAPI(request,request.nextUrl,{ tags:[],expirationsByCacheKind:new Map() },undefined,undefined)
      const workContext = { route:path, isStaticGeneration:false } as Parameters<typeof workAsyncStorage.run>[0]
      const response = await workAsyncStorage.run(workContext, () => workUnitAsyncStorage.run(context, () =>
        path === apiPath ? restoreRoute.GET(request,params) : path.endsWith('/play') ? playRoute.POST(request,params)
          : req.method === 'HEAD' ? audioRoute.HEAD(request,params) : audioRoute.GET(request,params)))
      if (path.endsWith('/audio')) audioRequests.push({method:req.method, range:req.headers.range, status:response.status, sessionCookie:(req.headers.cookie ?? '').split(';').some(value => value.trim().startsWith(authCookieName + '='))})
      if (path.endsWith('/audio') && response.ok) routeTiming = response.headers.get('server-timing') ?? ''
      if (stallMidstream && process.env.GUESS_SONG_QA_LATE_WAIT_ACK === '1' && phase === 'buffer-wait') {
        await lastData
        await delay(waitAckTimeout || staleWaitAck ? 2_000 : 200)
        delayedWaitAckReleased = true
        if (res.destroyed) return
      }
      response.headers.forEach((value,key)=>res.setHeader(key,value))
      res.writeHead(response.status)
      const reader = response.body?.getReader()
      if (reader) {
        try {
          for (let chunk=await reader.read();!chunk.done;chunk=await reader.read()) {
            if (res.destroyed) break
            res.write(chunk.value)
          }
        } finally { await reader.cancel().catch(()=>undefined) }
      }
      res.end()
    } catch (error) {
      routeErrors.push(error)
      if (!res.headersSent) res.writeHead(500)
      res.end()
    }
  }).listen(0,'127.0.0.1')
  try {
    await once(server,'listening')
    const address=server.address()
    assert.ok(address && typeof address!=='string')
    origin='http://127.0.0.1:'+address.port
    const user=await prisma.user.create({data:{id:userId,username:userId,usernameNormalized:userId,nickname:'隔离验证',passwordHash:'unused',status:'ACTIVE',Profile:{create:{displayName:'隔离验证'}}},select:{id:true,uid:true,username:true,nickname:true,role:true}})
    await prisma.guessSongQuestion.create({data:{id:clipId,songTitle:'Synthetic fixture',difficulty:'EASY',correctAnswer:'A',wrongOption1:'B',wrongOption2:'C',wrongOption3:'D',
      GuessSongAudioVariant:{create:{durationSeconds:5,storagePath:'listen-fixture/clip.mp3',fileSize:tone.length}}}})
    const attempt=issueQuestionAttemptToken()
    await prisma.guessSongSession.create({data:{id,userId,mode:'EASY',expiresAt:new Date(Date.now()+300_000),GuessSongSessionQuestion:{create:{
      id:qid,publicId:qid,questionId:clipId,position:1,playbackDurationSeconds:5,maxPlayCount:5,correctOptionKey:'a',
      questionAttemptTokenHash:attempt.hash,optionsSnapshot:[{key:'a',label:'A'},{key:'b',label:'B'},{key:'c',label:'C'},{key:'d',label:'D'}],
    }}}})
    const fixture=await buildFixtureBundle("import {createElement} from 'react';import {createRoot} from 'react-dom/client';import {GuessSongGame} from './app/entertainment/guess-song/GuessSongGame';createRoot(document.getElementById('root')).render(createElement(GuessSongGame,{initialSessionId:"+JSON.stringify(id)+",preparedPlayback:true}));")
    const engine=process.env.GUESS_SONG_ROUTE_WEBKIT_QA==='1'?webkit:chromium
    const browser=await engine.launch(process.env.GUESS_SONG_QA_CHANNEL === 'chrome' && engine === chromium ? {channel:'chrome'} : {})
    try {
      const context=await browser.newContext({viewport:{width:390,height:850},hasTouch:true})
      const guest=await context.request.get(origin+apiPath)
      assert.equal(guest.status(),401, String(routeErrors[0] || 'guest must be denied'))
      fixtureCookie = authCookieName + '=' + await createSessionToken(user) + '; Path=/; HttpOnly; SameSite=Lax'
      const page=await context.newPage()
      await page.goto(origin+'/fixture-login')
      if (waitAckTimeout) await page.evaluate(() => {
        // Observe the real fetch rejection without changing its promise outcome.
        // A browser timeout need not close the HTTP connection before the next
        // request arrives; the server socket is not evidence of client timeout.
        const realFetch = window.fetch.bind(window)
        window.fetch = async (...args: Parameters<typeof fetch>) => {
          try { return await realFetch(...args) }
          catch (error) {
            const init = args[1]
            if (typeof init?.body === 'string' && JSON.parse(init.body).phase === 'buffer-wait') {
              document.documentElement.dataset.listenWaitAckError = error instanceof Error ? error.name : String(error)
            }
            throw error
          }
        }
      })
      assert.equal((await context.request.get(origin+apiPath)).status(),200,'fixture session must authenticate with an HTTP-issued cookie')
      if(fixture.css) await page.addStyleTag({content:fixture.css})
      await page.addScriptTag({content:fixture.js})
      const cassette=page.getByTestId('cassette-player')
      await cassette.locator('button').click()
      for(let i=0;i<100&&!playableFetches;i++)await delay(60)
      assert.ok(playableFetches && !routeErrors.length, 'native audio should reach the authenticated real route: '+JSON.stringify(audioRequests)+' '+String(routeErrors[0]||'')+' '+(await page.locator('body').innerText()).slice(0,200))
      await delay(process.env.GUESS_SONG_QA_SLOW_DELIVERY==='1'?31_000:1_000)
      const pending=await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})
      assert.equal(pending.playCount,0)
      assert.equal(pending.answerDeadlineAt,null)
      assert.equal(await page.getByText('30s',{exact:true}).count(),1)
      allowMedia()
      try { await cassette.getByText('4 PLAYS',{exact:true}).waitFor({timeout:16_000}) }
      catch (error) {
        const state = await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})
        throw new Error('isolated playback did not confirm: '+JSON.stringify({playableFetches,playCount:state.playCount,body:(await page.locator('body').innerText()).slice(0,470),routeErrors:routeErrors.map(String)}),{cause:error})
      }
      const played=await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})
      assert.equal(played.playCount,1)
      assert.equal(played.answerDeadlineAt!.getTime()-played.firstPlayedAt!.getTime(),30_000)
      assert.equal(await prisma.guessSongPlayRequest.count({where:{sessionQuestionId:qid}}),1)
      assert.match(routeTiming,/listen_store_headers;dur=/)
      if (stallMidstream) {
        await cassette.getByText('缓冲中',{exact:true}).waitFor({timeout:8_000})
        const clock = page.getByText(/^\d+s$/)
        const before = Number.parseInt(await clock.innerText(), 10)
        await delay(process.env.GUESS_SONG_QA_LATE_WAIT_ACK === '1' ? 700 : 2_100)
        assert.equal(await cassette.getAttribute('data-phase'),'buffering')
        const after = Number.parseInt(await clock.innerText(), 10)
        console.info('native-midstream pause observation', { before, after })
        const during = await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})
        assert.equal(during.playCount,1)
        if (recoveryEnabled) {
          assert.equal(after,before,'bounded visible clock should hold during confirmed playback buffering')
          const receipt = await prisma.guessSongPlaybackPreparation.findUniqueOrThrow({where:{sessionQuestionId:qid}})
          assert.ok(receipt.stallObservedAt,'actual browser waiting signal reached the authenticated route')
          assert.equal(receipt.stallCreditedAt,null,'no compensation is granted until actual payload recovery')
        } else {
          assert.ok(after <= before - 1, 'baseline: visible time still elapses in genuine buffering')
        }
        assert.equal(during.answerDeadlineAt!.getTime(),played.answerDeadlineAt!.getTime())
        if (staleWaitAck) {
          await page.evaluate(() => window.dispatchEvent(new Event('ecfc:account-view-invalidated')))
          finishMedia()
          await delay(3_500)
          assert.equal(bufferSyncRequests, 0, 'an invalidated generation cannot sync its old account deadline')
          assert.equal((await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})).playCount, 1)
          assert.equal(await prisma.guessSongPlayRequest.count({where:{sessionQuestionId:qid}}), 1)
          assert.deepEqual(routeErrors,[])
          await context.close()
          return
        }
        const sync = recoveryEnabled ? page.waitForResponse(response => response.url().endsWith('/play') && response.request().postDataJSON()?.phase === 'buffer-sync') : null
        finishMedia()
        await cassette.getByText('正在播放',{exact:true}).waitFor({timeout:8_000})
        if (recoveryEnabled) {
          const syncResponse = await sync
          assert.equal(syncResponse?.status(),200,routeErrors.map(String).join('; '))
          const recovered = await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})
          const credit = recovered.answerDeadlineAt!.getTime()-played.answerDeadlineAt!.getTime()
          assert.ok(credit>=500 && credit<=3000, 'server must persist bounded recovered time: '+credit)
          assert.equal(recovered.playCount,1)
          assert.equal(bufferSyncRequests,1)
          assert.equal(await prisma.guessSongPlayRequest.count({where:{sessionQuestionId:qid}}),1)
          const totals = await prisma.guessSongSession.findUniqueOrThrow({where:{id},select:{score:true,wrongCount:true,totalPlayCount:true}})
          assert.deepEqual(totals,{score:0,wrongCount:0,totalPlayCount:1})
          if (waitAckTimeout) {
            assert.equal(syncArrivedBeforeWaitAck,true,'sync must recover before the deliberately withheld ACK arrives')
            assert.match(await page.locator('html').getAttribute('data-listen-wait-ack-error') || '', /^(TimeoutError|AbortError)$/,
              'the browser fetch itself, not a socket-close event, must prove the real ACK timeout')
          }
          assert.equal((await syncResponse!.json()).data.answerDeadlineAt,recovered.answerDeadlineAt!.toISOString())
          await delay(1_050)
          const resumed = Number.parseInt(await clock.innerText(),10)
          const expected = Math.max(0,Math.ceil((recovered.answerDeadlineAt!.getTime() - Date.now())/1000))
          assert.ok(Math.abs(resumed-expected)<=1, JSON.stringify({resumed,expected,credit}))
        }
      }
      if (manualPause) {
        await cassette.getByText('正在播放',{exact:true}).waitFor({timeout:8_000})
        await cassette.locator('button').click()
        await cassette.getByText('等待播放',{exact:true}).waitFor({timeout:8_000})
        const clock = page.getByText(/^\d+s$/)
        const before = Number.parseInt(await clock.innerText(),10)
        await delay(1_550)
        const after = Number.parseInt(await clock.innerText(),10)
        assert.ok(after < before,'manual pause must not freeze answer time')
        const receipt = await prisma.guessSongPlaybackPreparation.findUniqueOrThrow({where:{sessionQuestionId:qid}})
        assert.equal(receipt.stallObservedAt,null)
        assert.equal(receipt.stallCreditedAt,null)
        await cassette.locator('button').click()
        await cassette.getByText('正在播放',{exact:true}).waitFor({timeout:6_000})
        const resumed = await prisma.guessSongSessionQuestion.findUniqueOrThrow({where:{id:qid}})
        assert.equal(resumed.playCount,1)
        assert.equal(resumed.answerDeadlineAt!.getTime(),played.answerDeadlineAt!.getTime())
      }
      assert.deepEqual(routeErrors,[])
      await context.close()
    } finally { await browser.close() }
  } finally {
    allowMedia()
    finishMedia()
    globalThis.fetch=fetchOriginal
    server.closeAllConnections()
    await new Promise<void>(resolve=>server.close(()=>resolve()))
    await prisma.guessSongSession.deleteMany({where:{id}})
    await prisma.guessSongQuestion.deleteMany({where:{id:clipId}})
    await prisma.user.deleteMany({where:{id:userId}})
    await prisma.$disconnect()
  }
})
