import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('Web calendar and investigation pages do not replace the old App records route', () => {
  const route = readFileSync('app/api/shun-master/[action]/route.ts', 'utf8')
  assert.match(route, /action === 'record-pages'/)
  assert.match(route, /action === 'records'[\s\S]*shunRecords\(guard\.user\.id/)
  const client = readFileSync('app/shun-master/ShunMasterClient.tsx', 'utf8')
  assert.match(client, /useState<Filter>\('uninvestigated'\)/)
  assert.match(client, /currentRecordQuery\.current\.recordKey === q\.recordKey/)
  assert.match(client, /if \(signedIn\) void loadRecords\(side === 'in'\)/)
  assert.match(route, /shunIncomingWebPage\(guard\.user\.id, status === 'investigated' \? 'investigated' : 'uninvestigated', Number\(page\), focus\)/)
  assert.match(client, /aria-label="记录分页"/)
  assert.doesNotMatch(client, /aria-label="我的道具"/)
})

test('isolated MySQL: Beijing day boundaries, status filter before pagination and anonymous projection', {
  skip: process.env.SHUN_WEB_RECORDS_QA !== '1',
}, async () => {
  const endpoint = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(endpoint.hostname, '127.0.0.1')
  assert.equal(endpoint.port, '33379')
  assert.equal(endpoint.pathname, '/ecfc_leaderboard_qa')
  const { prisma } = await import('../lib/prisma')
  const { shunIncomingWebPage, shunOutgoingWebDay, SHUN_WEB_PAGE_SIZE } = await import('../lib/shun-web-records')
  const { shunRecords } = await import('../lib/shun-master')
  const stamp = 'qa-shun-pages-' + randomUUID().slice(0, 8)
  const person = (suffix: string) => stamp + '-' + suffix
  const master = person('master')
  const decoy = person('decoy')
  const missing = person('missing')
  const actors = Array.from({ length: 15 }, (_, i) => person('actor' + i))
  const ids = [master, decoy, ...actors]
  const clock = new Date('2026-12-04T16:35:00.000Z')
  const makeRound = (id: string, actorId: string, victimId: string, iso: string, day: string, result: 'SUCCESS' | 'FAILED' | null = null, candidates?: string[], goldenUntil?: Date) => ({
    id: stamp + '-' + id, actorId, victimId, requestId: randomUUID(), day, rolled: 4, amount: 4,
    createdAt: new Date(iso), goldenUntil: goldenUntil ?? new Date('2026-12-04T16:00:00Z'),
    candidates: candidates ?? [actorId, decoy, actors[0]], result,
  })
  try {
    await prisma.user.createMany({ data: ids.map(id => ({
      id, username: id, usernameNormalized: id, nickname: id, email: id + '@example.invalid', passwordHash: 'fixture', points: 0,
    })) })
    await prisma.shunMasterRound.createMany({ data: [
      makeRound('history-previous', master, actors[0], '2026-12-04T15:59:59Z', '2026-12-04'),
      makeRound('history-older', master, actors[1], '2026-12-01T21:00:00Z', '2026-12-02'),
      ...actors.slice(1, 13).map((actor, index) =>
        makeRound('in-' + index, actor, master, '2026-12-03T05:' + String(index).padStart(2, '0') + ':00Z', '2026-12-03')),
      makeRound('latest-no-candidate', actors[13], master, '2026-12-04T16:12:00Z', '2026-12-05', null, [actors[13], decoy]),
      makeRound('hidden-missing', actors[14], master, '2026-12-04T16:13:00Z', '2026-12-05', null, [actors[14], decoy, missing], new Date('2026-12-04T16:40:00Z')),
      makeRound('investigated-in', actors[0], master, '2026-12-04T05:30:00Z', '2026-12-04', 'FAILED'),
      makeRound('not-owned', actors[0], actors[1], '2026-12-04T16:15:00Z', '2026-12-05'),
    ] })
    const today = await shunOutgoingWebDay(master, undefined, undefined, clock)
    assert.equal(today?.day, '2026-12-05')
    assert.deepEqual(today?.records, [])
    assert.equal(today?.nextDate, '2026-12-04')
    const located = await shunOutgoingWebDay(master, undefined, stamp + '-history-previous', clock)
    assert.deepEqual(located?.records, [])
    assert.equal(located?.focused?.id, stamp + '-history-previous')
    const yesterday = await shunOutgoingWebDay(master, today!.nextDate!, undefined, clock)
    assert.deepEqual(yesterday?.records.map(row => row.id), [stamp + '-history-previous'])
    assert.equal(yesterday?.nextDate, '2026-12-02')
    const last = await shunOutgoingWebDay(master, yesterday!.nextDate!, undefined, clock)
    assert.equal(last?.previousDate, '2026-12-04')
    assert.equal(last?.nextDate, null)
    await prisma.shunMasterRound.create({ data: makeRound('midnight', master, actors[2], '2026-12-04T16:00:00Z', '2026-12-05') })
    assert.deepEqual((await shunOutgoingWebDay(master, undefined, undefined, clock))?.records.map(row => row.id), [stamp + '-midnight'])
    const openOne = await shunIncomingWebPage(master, 'uninvestigated', 1, stamp + '-not-owned', clock)
    assert.deepEqual(openOne.counts, { uninvestigated: 14, investigated: 1 })
    assert.equal(openOne.focused, null)
    assert.equal(openOne.records.length, SHUN_WEB_PAGE_SIZE)
    assert.equal(openOne.records[0]?.id, stamp + '-hidden-missing')
    assert.ok(openOne.records.every(row => row.person === null))
    const openTwo = await shunIncomingWebPage(master, 'uninvestigated', 2, undefined, clock)
    assert.equal(openTwo.records.at(-1)?.id, stamp + '-latest-no-candidate')
    assert.equal(new Set([...openOne.records, ...openTwo.records].map(r => r.id)).size, 14)
    const later = await shunIncomingWebPage(master, 'uninvestigated', 2, undefined, new Date('2026-12-04T16:40:00Z'))
    assert.ok(later.records.some(row => row.id === stamp + '-hidden-missing' && 'canCapture' in row && !row.canCapture))
    const investigated = await shunIncomingWebPage(master, 'investigated', 88, undefined, clock)
    assert.equal(investigated.page, 1)
    assert.deepEqual(investigated.records.map(row => row.id), [stamp + '-investigated-in'])
    const legacy = await shunRecords(master, 'out')
    assert.equal('day' in legacy, false)
    assert.equal('nextCursor' in legacy, true)
    assert.ok(legacy.records.some(row => row.id === stamp + '-history-previous'))
  } finally {
    await prisma.shunMasterRound.deleteMany({ where: { id: { startsWith: stamp + '-' }, actorId: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: { in: ids }, username: { startsWith: stamp + '-' } } })
    await prisma.$disconnect()
  }
})

test('record-pages route returns private classified pages using verified viewer, not request owner', async () => {
  const { default: ts }=await import('typescript')
  const { NextResponse }=await import('next/server')
  const { runInThisContext }=await import('node:vm')
  const calls:unknown[][]=[]
  const handlers:Record<string,(request:Request,context:{params:Promise<{action:string}>})=>Promise<Response>>={}
  const dependencies:Record<string,unknown>={
    'next/server':{NextResponse},
    '@/lib/security':{requireRequestUser:async(request:Request)=>request.headers.get('x-fixture-account')==='viewer'
      ? {user:{id:'viewer'}}:{response:new Response(null,{status:401})},enforceApiRateLimit:async()=>null},
    '@/lib/shun-result':{isShunHistoryRecordId:()=>true},
    '@/lib/shun-master':{},'@/lib/shun-combo':{},'@/lib/shun-pack-purchase':{},'@/lib/registration-fee':{},
    '@/lib/shun-web-records':{shunIncomingWebPage:async(...args:unknown[])=>{calls.push(args);return {records:[],incomingChallenges:[{id:'fixture-letter',status:args[1]==='investigated'?'SETTLED':'WAITING'}],page:args[2],maxPage:2,counts:{uninvestigated:12,investigated:11}}}},
  }
  const { outputText }=ts.transpileModule(readFileSync('app/api/shun-master/[action]/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  runInThisContext('(function(exports,require){'+outputText+'\n})')(handlers,(id:string)=>{assert.ok(Object.hasOwn(dependencies,id),id);return dependencies[id]})
  const context={params:Promise.resolve({action:'record-pages'})}
  const request=(filter:string,authorized:boolean=true)=>new Request('http://localhost/api/shun-master/record-pages?side=in&investigation='+filter+'&page=2&userId=outsider',{headers:authorized?{'x-fixture-account':'viewer'}:{}})
  for(const filter of ['uninvestigated','investigated']){
    const reply=await handlers.GET(request(filter),context)
    assert.equal(reply.status,200);assert.equal(reply.headers.get('cache-control'),'private, no-store')
    const result=await reply.json();assert.equal(result.incomingChallenges[0].status,filter==='investigated'?'SETTLED':'WAITING')
    assert.equal(result.page,2)
  }
  assert.equal((await handlers.GET(request('invalid'),context)).status,400)
  assert.equal((await handlers.GET(request('investigated',false),context)).status,401)
  assert.deepEqual(calls,[['viewer','uninvestigated',2,undefined],['viewer','investigated',2,undefined]])
})