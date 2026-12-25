import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const enabled = process.env.GUESS_SONG_FULL_BROWSER_QA === '1'
const sessionId = 'isolated-listen-browser'
const apiPath = '/api/entertainment/guess-song/sessions/' + sessionId
const clock = () => new Date(Date.now() + 30_000).toISOString()
const dateFar = () => new Date(Date.now() + 5 * 60_000).toISOString()

function wavFixture() {
  const samples = 80_000
  const data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22)
  data.writeUInt32LE(16000, 24); data.writeUInt32LE(32000, 28); data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(samples * 2, 40)
  for (let offset = 0; offset < samples; offset++) {
    data.writeInt16LE(Math.round(4000 * Math.sin(offset * 2 * Math.PI * 440 / 16000)), 44 + offset * 2)
  }
  return data
}

const entry = [
  "import { createElement } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { GuessSongGame } from './app/entertainment/guess-song/GuessSongGame'",
  "createRoot(document.getElementById('root')).render(createElement(GuessSongGame, { initialSessionId: 'isolated-listen-browser', preparedPlayback: true }))",
].join('\n')

for (const engine of [chromium, webkit]) test('real ' + engine.name() + ' prepared playback confirms only after progressing audio', {
  skip: !enabled || (engine === webkit && process.env.GUESS_SONG_WEBKIT_QA !== '1'),
  timeout: 90_000,
}, async () => {
  const fixture = await buildFixtureBundle(entry)
  const tone = wavFixture()
  const browser = await (engine === chromium ? chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch()) : webkit.launch())
  let releaseMedia!: () => void
  const permission = new Promise<void>(resolve => { releaseMedia = resolve })
  let mediaRequested = false
  const mediaServer = createServer(async (req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<meta charset=utf-8><div id=root></div>'); return }
    if (req.url !== '/qa-listen.wav') { res.writeHead(404).end(); return }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), tone.length - 1) : tone.length - 1
    const body = tone.subarray(start, end + 1)
    if (req.method !== 'HEAD') { mediaRequested = true; await permission }
    if (res.destroyed) return
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'audio/wav', 'Content-Length': String(body.length), 'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + tone.length } : {}),
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  }).listen(0, '127.0.0.1')
  await once(mediaServer, 'listening')
  const address = mediaServer.address()
  if (!address || typeof address === 'string') throw new Error('Media fixture could not listen')
  const origin = 'http://127.0.0.1:' + address.port
  const mediaUrl = '/qa-listen.wav'
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 }, hasTouch: true })
    let prepares = 0
    let confirmations = 0
    let idempotencyKey = ''
    const question = {
      answerMode: 'CHOICE', publicId: 'isolated-public-q', questionAttemptToken: 'fixture-attempt',
      position: 1, playbackDurationSeconds: 5, maxPlayCount: 5, playCount: 0, remainingPlayCount: 5,
      options: [{ key: 'a', label: '一' }, { key: 'b', label: '二' }, { key: 'c', label: '三' }, { key: 'd', label: '四' }],
      answerDeadlineAt: null, answerAvailableAt: null,
    }
    const session = {
      id: sessionId, mode: 'EASY', modeLabel: '简单', status: 'IN_PROGRESS', riskScore: 0, isValid: true,
      clientSessionToken: 'fixture-session-token', score: 0, correctCount: 0, wrongCount: 0, currentStreak: 0,
      maxStreak: 0, livesRemaining: 3, maxWrongCount: 3, totalPlayCount: 0, currentPosition: 1,
      totalQuestions: null, expiresAt: dateFar(), pausedAt: null, completedAt: null, question,
    }
    const wrapped = (data: unknown) => ({ ok: true, data, error: null })
    await context.route(origin + apiPath, route => route.fulfill({ json: wrapped(session) }))
    await context.route(origin + apiPath + '/play', async route => {
      const body = route.request().postDataJSON()
      assert.equal(body.clientSessionToken, session.clientSessionToken)
      if (body.phase === 'prepare') {
        prepares++
        idempotencyKey = body.requestKey
        return route.fulfill({ json: wrapped({ requestKey: idempotencyKey, audioUrl: mediaUrl, expiresAt: dateFar() }) })
      }
      assert.equal(body.phase, 'confirm')
      assert.equal(body.requestKey, idempotencyKey)
      confirmations++
      return route.fulfill({ json: wrapped({
        audioUrl: mediaUrl, durationSeconds: 5, playCount: 1, remainingPlayCount: 4,
        answerDeadlineAt: clock(), answerAvailableAt: new Date().toISOString(), expiresAt: dateFar(),
      }) })
    })
    const page = await context.newPage()
    await page.goto(origin + '/')
    if (fixture.css) await page.addStyleTag({ content: fixture.css })
    await page.addScriptTag({ content: fixture.js })
    const cassette = page.getByTestId('cassette-player')
    for (let i = 0; i < 100 && prepares === 0; i++) await delay(30)
    assert.equal(prepares, 1, 'first question prepares in the background')
    assert.equal(mediaRequested, false)
    assert.equal(confirmations, 0)
    await cassette.locator('button').click()
    for (let i = 0; i < 120 && !mediaRequested; i++) await delay(40)
    assert.equal(mediaRequested, true, JSON.stringify({ prepares, confirmations, title: await page.title(), body: (await page.locator("body").innerText()).slice(0, 320) }))
    const wait = process.env.GUESS_SONG_QA_SLOW_DELIVERY === '1' ? 31_000 : 1_000
    await delay(wait)
    assert.equal(prepares, 1)
    assert.equal(confirmations, 0)
    assert.match(await cassette.textContent() || '', /5 PLAY/)
    assert.equal(await page.getByText('30s', { exact: true }).count(), 1)
    assert.doesNotMatch(await cassette.getAttribute('class') || '', /is-playing/)
    const left = cassette.locator('[data-reel-tape=left]')
    const right = cassette.locator('[data-reel-tape=right]')
    const beforeLeft = Number(await left.getAttribute('r'))
    const beforeRight = Number(await right.getAttribute('r'))
    assert.ok(beforeLeft > beforeRight)
    releaseMedia()
    await cassette.getByText('4 PLAYS', { exact: true }).waitFor()
    assert.equal(confirmations, 1)
    assert.match(await cassette.getAttribute('class') || '', /is-playing/)
    await page.waitForFunction(() => Number(document.querySelector('[data-reel-tape=right]')?.getAttribute('r')) > 24.5)
    assert.ok(Number(await left.getAttribute('r')) < beforeLeft)
    assert.ok(Number(await right.getAttribute('r')) > beforeRight)
    const angles = await cassette.locator('[data-reel-rotor]').evaluateAll(nodes => nodes.map(node => (node as SVGElement).style.transform))
    assert.notEqual(angles[0], angles[1])
    await context.close()
  } finally {
    releaseMedia()
    await browser.close()
    mediaServer.closeAllConnections()
    await new Promise<void>(resolve => mediaServer.close(() => resolve()))
  }
})

for (const engine of [chromium, webkit]) test('one visible cassette across four successive real ' + engine.name() + ' answer transitions', {
  skip: !enabled || (engine === webkit && process.env.GUESS_SONG_WEBKIT_QA !== '1'), timeout: 90_000,
}, async () => {
  const fixture=await buildFixtureBundle(entry)
  const tone=wavFixture()
  const server=createServer((req,res)=>{
    if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<meta charset=utf-8><div id=root></div>');return}
    if(req.url!=='/qa-round.wav'){res.writeHead(404).end();return}
    const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'')
    const start=range?Number(range[1]):0,end=range?.[2]?Math.min(Number(range[2]),tone.length-1):tone.length-1
    const body=tone.subarray(start,end+1)
    res.writeHead(range?206:200,{'Content-Type':'audio/wav','Content-Length':String(body.length),'Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${tone.length}`}:{})})
    res.end(req.method==='HEAD'?undefined:body)
  }).listen(0,'127.0.0.1')
  await once(server,'listening'); const address=server.address();assert.ok(address&&typeof address!=='string')
  const origin='http://127.0.0.1:'+address.port
  const browser=await engine.launch()
  const mode=(position:number)=>({id:sessionId,mode:'EASY',modeLabel:'Simple',status:'IN_PROGRESS',riskScore:0,isValid:true,clientSessionToken:'fixture-session-token',score:(position-1)*100,correctCount:position-1,wrongCount:0,currentStreak:position-1,maxStreak:position-1,livesRemaining:3,maxWrongCount:3,totalPlayCount:position-1,currentPosition:position,totalQuestions:null,expiresAt:dateFar(),pausedAt:null,completedAt:null,question:{answerMode:'CHOICE',publicId:'round-'+position,questionAttemptToken:'attempt-'+position,position,playbackDurationSeconds:5,maxPlayCount:5,playCount:0,remainingPlayCount:5,options:[{key:'a',label:'Fixture answer'},{key:'b',label:'Other choice'}],answerDeadlineAt:null,answerAvailableAt:null}})
  const wrapped=(data:unknown)=>({ok:true,data,error:null})
  try{
    const context=await browser.newContext({viewport:engine===webkit?{width:390,height:850}:{width:1440,height:900},hasTouch:engine===webkit})
    let current=1
    const prepared=new Map<string,string>(), confirmed:string[]=[], answered:string[]=[]
    await context.route(origin+apiPath,route=>route.fulfill({json:wrapped(mode(current))}))
    await context.route(origin+apiPath+'/play',async route=>{
      const input=route.request().postDataJSON(),q='round-'+current
      assert.equal(input.questionId,q)
      if(input.phase==='prepare'){
        assert.equal(prepared.has(q),false,'one preparation per current round');prepared.set(q,input.requestKey)
        return route.fulfill({json:wrapped({requestKey:input.requestKey,audioUrl:'/qa-round.wav',expiresAt:dateFar()})})
      }
      assert.equal(input.phase,'confirm');assert.equal(input.requestKey,prepared.get(q));confirmed.push(q)
      return route.fulfill({json:wrapped({audioUrl:'/qa-round.wav',durationSeconds:5,playCount:1,remainingPlayCount:4,answerDeadlineAt:clock(),answerAvailableAt:new Date().toISOString(),expiresAt:dateFar()})})
    })
    await context.route(origin+apiPath+'/answer',async route=>{
      const input=route.request().postDataJSON(),q='round-'+current; assert.equal(input.questionId,q);assert.equal(input.optionKey,'a');assert.equal(input.questionAttemptToken,'attempt-'+current);answered.push(q)
      current++
      return route.fulfill({json:wrapped({duplicate:false,correct:true,answerStatus:'CORRECT',skipped:false,correctSongTitle:'Fixture answer',correctSongArtist:null,correctSongAlbumTitle:null,correctSongReleaseYear:null,correctSongDescription:null,awardedScore:100,session:mode(current),ranks:null})})
    })
    const page=await context.newPage();await page.goto(origin+'/');await page.addStyleTag({content:fixture.css});await page.addScriptTag({content:fixture.js})
    const counts:number[]=[]
    for(let i=1;i<=4;i++){
      const question='round-'+i
      await page.locator('.guess-play-level strong').getByText('第 '+i+' 关',{exact:true}).waitFor()
      const players=page.getByTestId('cassette-player');await players.last().waitFor()
      counts.push(await players.count())
      const cassette=players.last();assert.match(await cassette.textContent()||'',/5 PLAYS/)
      assert.equal(await page.locator('.guess-play-header').getByText('30s',{exact:true}).count(),1)
      for(let j=0;j<100&&!prepared.has(question);j++)await delay(30)
      assert.ok(prepared.has(question));assert.equal(confirmed.length,i-1)
      await cassette.getByRole('button',{name:'播放音频'}).click()
      await cassette.getByText('4 PLAYS',{exact:true}).waitFor();assert.equal(confirmed.length,i)
      await page.getByTestId('answer-grid').getByText('Fixture answer',{exact:true}).click()
      await page.locator('.guess-confirm-button').click()
      await page.getByRole('dialog').waitFor()
    }
    console.info('LISTEN_CASSETTES_PER_ROUND',engine.name(),counts.join(','))
    assert.deepEqual(counts,[1,1,1,1]);assert.deepEqual(confirmed,['round-1','round-2','round-3','round-4']);assert.deepEqual(answered,confirmed)
    await context.close()
  }finally{await browser.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})