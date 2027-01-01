import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'

test('isolated real HTTP, authenticated draw and receipt: concurrent last serial, rollback, replay and account isolation', {
  skip: process.env.ANGEL_GIFT_HTTP_MYSQL_QA !== '1', timeout: 360_000,
}, async (t) => {
  // Fail before importing Prisma or auth if the explicitly isolated database is not present.
  const db = new URL(process.env.DATABASE_URL || '')
  assert.equal(db.protocol, 'mysql:')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.port, '33437')
  assert.equal(db.pathname, '/ecfc_angel_gift_qa')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
  process.env.JWT_SECRET = randomBytes(48).toString('hex')
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED = '1'
  const { prisma } = await import('../lib/prisma')
  const { createMobileAccessToken } = await import('../lib/mobile-auth')
  const drawRoute = await import('../app/api/angel-gift/route')
  const { projectPharmacyRankingBatch } = await import('../lib/pharmacy-ranking-projection')
  const { readyPharmacyRankingBatches } = await import('../lib/pharmacy-ranking-worker')
  const receiptRoute = await import('../app/api/angel-gift/draw-result/route')
  const recycleAllRoute = await import('../app/api/angel-gift/recycle/all/route')
  const rankingRoute = await import('../app/api/angel-gift/ranking/route')
  const {middleware}=await import('../middleware')
  const {NextRequest}=await import('next/server')
  const adminRankingRoute = await import('../app/api/admin/angel-gift/ranking/route')
  t.after(async () => { await prisma.$disconnect() })
  assert.equal(await prisma.user.count(), 0, 'requires isolated empty fixture')
  assert.equal(await prisma.pharmacyCampaign.count(), 0, 'requires isolated empty fixture')
  // Real socket with actual route handlers and actual Prisma/auth modules.
  // Ranking reads and receipt recovery pass through actual Next middleware before the route.
  // Other historical draw tests keep their existing direct route transport. A test-only transport can drop
  // the response after the route commits, faithfully modeling a lost receipt.
  let origin = ''
  let dropped = 0
  const server = createServer(async (incoming, outgoing) => {
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(name, value)
      const request = new Request(origin + incoming.url, {
        method: incoming.method, headers, ...(incoming.method === 'GET' || incoming.method === 'HEAD' ? {} : {body: Readable.toWeb(incoming) as ReadableStream, duplex:'half'}),
      } as RequestInit)
      const route = incoming.url === '/api/angel-gift' ? drawRoute : incoming.url === '/api/angel-gift/draw-result' ? receiptRoute : null
      const ranking = incoming.url?.startsWith('/api/angel-gift/ranking?') && incoming.method==='GET'
      const receiptRecovery=incoming.url==='/api/angel-gift/draw-result'&&incoming.method==='POST'
      if(ranking||receiptRecovery){
        const ingress=await middleware(new NextRequest(request.url,{method:incoming.method,headers}))
        if(ingress.headers.get('x-middleware-next')!=='1'){
          outgoing.writeHead(ingress.status,Object.fromEntries(ingress.headers))
          outgoing.end(Buffer.from(await ingress.arrayBuffer()));return
        }
      }
      const adminRanking=incoming.url?.startsWith('/api/admin/angel-gift/ranking?')&&incoming.method==='GET'
      const readCabinet = incoming.url?.startsWith('/api/angel-gift?') && incoming.method==='GET'
      const recycleAll = incoming.url === '/api/angel-gift/recycle/all' && incoming.method === 'POST'
      if (!adminRanking&&!ranking&&!readCabinet&&!recycleAll&&(!route || incoming.method !== 'POST')) { outgoing.writeHead(404).end(); return }
      const response = adminRanking?await adminRankingRoute.GET(request):ranking?await rankingRoute.GET(request):readCabinet?await drawRoute.GET(request):recycleAll?await recycleAllRoute.POST(request):await route!.POST(request)
      if (headers.get('x-qa-drop-after-commit') === '1') {
        assert.equal(response.status, 200)
        dropped++
        outgoing.destroy()
        return
      }
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      console.error('fixture HTTP handler', error)
      outgoing.destroy()
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  origin = 'http://127.0.0.1:' + address.port
  const seed = async (role:'USER'|'SUPER_ADMIN'='USER') => {
    const name = 'gift-http-' + randomUUID()
    const user = await prisma.user.create({ data: { username: name, usernameNormalized: name, nickname: name,
      passwordHash: 'fixture-only', email: name + '@example.invalid', points: 200, status: 'ACTIVE', role,
      Profile: { create: { displayName: name } } } })
    const session = await prisma.mobileAuthSession.create({ data: { userId: user.id,
      refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 900_000) } })
    const token = await createMobileAccessToken(user.id, session.id)
    return { id: user.id, sessionId: session.id, token }
  }
  const window = { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() + 3600_000) }
  const pointsRound = await prisma.pharmacyCampaign.create({ data: { title: 'HTTP points fixture', status: 'ACTIVE',
    drawCost: 7, ...window, PharmacyPrize: { create: { type: 'POINTS', name: 'Fixture', weight: 100, rewardAmount: 13 } } } })
  const lastBadge = await prisma.badge.create({ data: { name: 'Last HTTP serial', code: 'HTTP_LAST', slug: 'http-last' } })
  await prisma.badgeSerialEdition.create({ data: { badgeId: lastBadge.id, kind: 'LIMITED', enabled: true, total: 1, digits: 3, method: 'SEQUENTIAL' } })
  const limitedRound = await prisma.pharmacyCampaign.create({ data: { title: 'HTTP limited fixture', status: 'ACTIVE', drawCost: 7, ...window,
    PharmacyPrize: { create: { type: 'BADGE', badgeId: lastBadge.id, weight: 100 } } } })
  const post = async (token: string, body: object, receipt = false, extra: Record<string, string> = {}) => {
    const r = await fetch(origin + '/api/angel-gift' + (receipt ? '/draw-result' : ''), {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...extra },
      body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
    })
    return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') }
  }
  const [a, b] = await Promise.all([seed(), seed()])
  const lost = { campaignId: pointsRound.id, drawCount: 5, idempotencyKey: randomUUID(), userId: b.id }
  for(const token of ['', 'invalid-receipt-bearer']){
    const denied=await post(token,lost,true)
    assert.ok([401,403].includes(denied.status),'invalid or anonymous receipt access must fail closed')
  }
  const pending = await post(a.token, lost, true)
  assert.equal(pending.status, 404)
  assert.equal(pending.body.code, 'DRAW_RESULT_PENDING')
  assert.equal(await prisma.pharmacyDraw.count(), 0)
  await assert.rejects(post(a.token, lost, false, { 'x-qa-drop-after-commit': '1' }))
  assert.equal(dropped, 1)
  const recovered = await post(a.token, lost, true)
  assert.equal(recovered.status, 200)
  assert.match(recovered.cache || '', /no-store/)
  assert.equal(recovered.body.data.draws.length, 5)
  assert.ok(recovered.body.data.draws.every((d: { balanceAfter: number }) => d.balanceAfter >= 200))
  assert.equal((await post(b.token, lost, true)).status, 404)
  const replay = await post(a.token, lost)
  assert.equal(replay.status, 200)
  assert.equal(replay.body.data.duplicateRequest, true)
  assert.deepEqual(replay.body.data.draws.map((d: { id: string }) => d.id), recovered.body.data.draws.map((d: { id: string }) => d.id))
  assert.equal((await post(a.token, { ...lost, drawCount: 1 }, true)).status, 409)
  assert.equal(await prisma.pharmacyDraw.count({ where: { userId: b.id } }), 0)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: b.id } })).points, 200)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).points, 230)
  const ten = { campaignId: pointsRound.id, drawCount: 10, idempotencyKey: randomUUID() }
  const parallel = await Promise.all(Array.from({ length: 10 }, () => post(a.token, ten)))
  assert.ok(parallel.every(r => r.status === 200))
  const batchIds = parallel.map(r => r.body.data.draws.map((d: { id: string }) => d.id))
  assert.ok(batchIds.every(ids => JSON.stringify(ids) === JSON.stringify(batchIds[0])))
  assert.equal(batchIds[0].length, 10)
  const tenReceipt=await post(a.token,ten,true)
  assert.equal(tenReceipt.status,200)
  assert.equal(tenReceipt.body.data.duplicateRequest,true)
  assert.deepEqual(tenReceipt.body.data.draws.map((d:{id:string})=>d.id),batchIds[0])
  assert.equal((await post(b.token,ten,true)).status,404)
  assert.equal(await prisma.pharmacyDraw.count({ where: { userId: a.id } }), 15)
  const ordered = await prisma.pharmacyDraw.findMany({where:{userId:a.id,campaignId:pointsRound.id},orderBy:{rankingOrdinal:'asc'},select:{id:true,rankingOrdinal:true}})
  assert.deepEqual(ordered.map(x=>x.rankingOrdinal),Array.from({length:15},(_,i)=>i+1))
  const captures = await prisma.pharmacyRankingDrawBatch.findMany({where:{userId:a.id,campaignId:pointsRound.id},orderBy:{firstOrdinal:'asc'}})
  assert.deepEqual(captures.map(x=>[x.firstOrdinal,x.drawCount]),[[1,5],[6,10]])
  assert.deepEqual(captures.flatMap(x=>x.drawIds as string[]),ordered.map(x=>x.id))
  assert.equal(await projectPharmacyRankingBatch(captures[1].id),'WAITING_ORDER')
  const sameEvent=await Promise.all([projectPharmacyRankingBatch(captures[0].id),projectPharmacyRankingBatch(captures[0].id)])
  assert.deepEqual(sameEvent.sort(),['APPLIED','PROCESSED'])
  assert.equal(await projectPharmacyRankingBatch(captures[1].id),'APPLIED')
  const projected=await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:pointsRound.id,userId:a.id}}})
  assert.equal(projected.actualDraws,15)
  assert.equal(projected.cost,BigInt(105))
  assert.equal(projected.blackScore,15)
  assert.equal(projected.fortuneScore,null)
  assert.equal(await prisma.pointLog.count({ where: { userId: a.id, action: 'PHARMACY_DRAW_COST' } }), 15)
  assert.equal(await prisma.pointLog.count({ where: { userId: a.id, action: 'PHARMACY_PRIZE_REWARD' } }), 15)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).points, 290)
  assert.equal((await post(b.token, { ...lost, drawCount: 1 }, false, { origin: 'https://other.invalid', 'sec-fetch-site': 'cross-site' })).status, 403)
  // Separate keys on the same user and campaign are concurrently accepted once each.
  const distinct = await Promise.all([1,5].map(drawCount => post(a.token,{campaignId:pointsRound.id,drawCount,idempotencyKey:randomUUID()})))
  assert.ok(distinct.every(r=>r.status===200))
  const afterDistinct=await prisma.pharmacyDraw.findMany({where:{userId:a.id,campaignId:pointsRound.id},orderBy:{rankingOrdinal:'asc'},select:{id:true,rankingOrdinal:true}})
  assert.deepEqual(afterDistinct.map(x=>x.rankingOrdinal),Array.from({length:21},(_,i)=>i+1))
  const distinctCaptures=await prisma.pharmacyRankingDrawBatch.findMany({where:{userId:a.id,campaignId:pointsRound.id},orderBy:{firstOrdinal:'asc'}})
  assert.deepEqual(distinctCaptures.map(x=>x.drawCount).slice(2).sort((a,b)=>a-b),[1,5])
  assert.deepEqual(distinctCaptures.flatMap(x=>x.drawIds as string[]),afterDistinct.map(x=>x.id))
  assert.equal(await prisma.pointLog.count({where:{userId:a.id,action:'PHARMACY_DRAW_COST'}}),21)
  // A capture-off interval has real old rows, not fabricated ordinals. Re-enable after it.
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='0'
  const legacy=await post(a.token,{campaignId:pointsRound.id,drawCount:1,idempotencyKey:randomUUID()})
  assert.equal(legacy.status,200)
  assert.equal(await prisma.pharmacyDraw.count({where:{userId:a.id,campaignId:pointsRound.id,rankingOrdinal:null}}),1)
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='1'
  const resumed=await post(a.token,{campaignId:pointsRound.id,drawCount:1,idempotencyKey:randomUUID()})
  assert.equal(resumed.status,200)
  const latestCapture=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{userId:a.id,campaignId:pointsRound.id},orderBy:{firstOrdinal:'desc'}})
  assert.equal(latestCapture.firstOrdinal,23,'capture must preserve the uncaptured historical gap')
  for(const event of distinctCaptures.slice(2)) assert.equal(await projectPharmacyRankingBatch(event.id),'APPLIED')
  assert.equal(await projectPharmacyRankingBatch(latestCapture.id),'WAITING_ORDER')
  assert.equal((await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:pointsRound.id,userId:a.id}}})).actualDraws,21)
  assert.deepEqual(latestCapture.drawIds,[resumed.body.data.draw.id])
  // 100 real separate authenticated sessions contend for the same one serial.
  const contenders = []
  for (let n = 0; n < 100; n += 10) contenders.push(...await Promise.all(Array.from({ length: 10 }, seed)))
  const key = randomUUID()
  const body = { campaignId: limitedRound.id, drawCount: 1, idempotencyKey: key, userId: b.id }
  const results = await Promise.all(contenders.map(u => post(u.token, body)))
  const winners = results.flatMap((r, i) => r.status === 200 ? [i] : [])
  console.log('HTTP limited serial', { participants: contenders.length, successes: winners.length,
    statusCounts: results.reduce<Record<number, number>>((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc }, {}) })
  assert.equal(winners.length, 1)
  const winner = contenders[winners[0]]
  assert.equal(results[winners[0]].body.data.draw.badge.serial, '001 / 1')
  assert.ok(results.every((r, i) => i === winners[0] || (r.status === 409 && r.body.code === 'INVALID_PRIZE_POOL')))
  const ids = contenders.map(u => u.id)
  assert.equal(await prisma.pharmacyDraw.count({ where: { campaignId: limitedRound.id } }), 1)
  const serialCaptures=await prisma.pharmacyRankingDrawBatch.findMany({where:{campaignId:limitedRound.id}})
  assert.equal(serialCaptures.length,1,'failed limited grants must leave no capture event')
  assert.equal(serialCaptures[0].userId,winner.id)
  assert.equal(serialCaptures[0].firstOrdinal,1)
  assert.equal(await prisma.userBadge.count({ where: { badgeId: lastBadge.id } }), 1)
  assert.equal(await prisma.pointLog.count({ where: { userId: { in: ids }, action: 'PHARMACY_DRAW_COST' } }), 1)
  assert.equal(await prisma.pharmacyDuplicateInventory.count({ where: { campaignId: limitedRound.id } }), 0)
  assert.equal(await prisma.user.count({ where: { id: { in: ids }, points: 200 } }), 99)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: winner.id } })).points, 193)
  const winnerReceipt = await post(winner.token, body, true)
  assert.equal(winnerReceipt.status, 200)
  assert.equal(winnerReceipt.body.data.draw.id, results[winners[0]].body.data.draw.id)
  const loser = contenders.find(u => u.id !== winner.id)!
  assert.equal((await post(loser.token, body, true)).status, 404)
  // Same account may legitimately draw a duplicate when the final serial is already owned.
  const duplicate = await post(winner.token, { ...body, idempotencyKey: randomUUID() })
  assert.equal(duplicate.status, 200)
  assert.equal(duplicate.body.data.draw.isDuplicate, true)
  assert.equal(await prisma.userBadge.count({ where: { badgeId: lastBadge.id } }), 1)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: winner.id } })).points, 186)
  assert.equal(await prisma.pharmacyRankingDrawBatch.count({where:{campaignId:limitedRound.id,userId:winner.id}}),2)
  assert.equal(await prisma.pharmacyRankingDrawBatch.count({where:{campaignId:limitedRound.id,userId:{not:winner.id}}}),0)
  const winnerEvents=await prisma.pharmacyRankingDrawBatch.findMany({where:{campaignId:limitedRound.id},orderBy:{firstOrdinal:'asc'}})
  const readyBefore=await readyPharmacyRankingBatches()
  assert.ok(readyBefore.some(event=>event.id===winnerEvents[0].id))
  assert.ok(!readyBefore.some(event=>event.id===latestCapture.id||event.id===winnerEvents[1].id))
  assert.equal(await projectPharmacyRankingBatch(winnerEvents[0].id),'APPLIED')
  const readyAfter=await readyPharmacyRankingBatches()
  assert.ok(readyAfter.some(event=>event.id===winnerEvents[1].id))
  assert.ok(!readyAfter.some(event=>event.id===latestCapture.id))
  assert.equal(await projectPharmacyRankingBatch(winnerEvents[1].id),'APPLIED')
  const winnerProjection=await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:limitedRound.id,userId:winner.id}}})
  assert.equal(winnerProjection.actualDraws,2)
  assert.equal(winnerProjection.collected,1)
  assert.equal(winnerProjection.completionOrdinal,1)
  assert.equal(winnerProjection.fortuneScore,1)
  assert.equal(winnerProjection.blackScore,1)
  assert.equal(await prisma.pharmacyRankingUserPeriod.count({where:{campaignId:limitedRound.id,userId:{not:winner.id}}}),0)
  // Historical prefix generated by the exact same HTTP draw route with capture disabled.
  // The isolated fixture dates prove its single points-only prize was unchanged at start.
  const historicalRound=await prisma.pharmacyCampaign.create({data:{title:'HTTP historical fixture',status:'ACTIVE',drawCost:7,...window,
    PharmacyPrize:{create:{type:'POINTS',name:'Historical',weight:100,rewardAmount:13,createdAt:new Date(window.startsAt.getTime()-1000),updatedAt:new Date(window.startsAt.getTime()-1000)}}}})
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='0'
  const historicalA=await post(a.token,{campaignId:historicalRound.id,drawCount:5,idempotencyKey:randomUUID()})
  const historicalB=await post(b.token,{campaignId:historicalRound.id,drawCount:1,idempotencyKey:randomUUID()})
  assert.equal(historicalA.status,200)
  assert.equal(historicalB.status,200)
  assert.equal(await prisma.pharmacyRankingPeriod.count({where:{campaignId:historicalRound.id}}),0)
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='1'
  const capturedLater=await post(b.token,{campaignId:historicalRound.id,drawCount:1,idempotencyKey:randomUUID()})
  assert.equal(capturedLater.status,200)
  const laterEvent=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{campaignId:historicalRound.id}})
  assert.equal(laterEvent.firstOrdinal,2)
  assert.equal(await projectPharmacyRankingBatch(laterEvent.id),'WAITING_PERIOD')
  const historicalBalances=await prisma.user.findMany({where:{id:{in:[a.id,b.id]}},select:{id:true,points:true},orderBy:{id:'asc'}})
  const historicalLogCount=await prisma.pointLog.count({where:{pharmacyDrawId:{in:[...historicalA.body.data.draws,...historicalB.body.data.draws,...capturedLater.body.data.draws].map((x:{id:string})=>x.id)}}})
  const {initializeHistoricalPharmacyRankingPeriod,backfillPharmacyRankingPeriod,rollbackHistoricalPharmacyRankingPrefix}=await import('../lib/pharmacy-ranking-backfill')
  await assert.rejects(initializeHistoricalPharmacyRankingPeriod(historicalRound.id),/DISABLED_OR_SCOPE/)
  process.env.ANGEL_GIFT_RANKING_BACKFILL_ENABLED='1'
  const initialized=await initializeHistoricalPharmacyRankingPeriod(historicalRound.id)
  assert.equal(initialized.evidence,'VERIFIED')
  assert.equal((await initializeHistoricalPharmacyRankingPeriod(historicalRound.id)).status,'EXISTS')
  assert.deepEqual(await backfillPharmacyRankingPeriod(historicalRound.id,1),{processed:1,complete:false})
  await assert.rejects(rollbackHistoricalPharmacyRankingPrefix(historicalRound.id,1),/ROLLBACK_DISABLED/)
  process.env.ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED='1'
  assert.deepEqual(await rollbackHistoricalPharmacyRankingPrefix(historicalRound.id,1),{processed:1,complete:false})
  assert.deepEqual(await rollbackHistoricalPharmacyRankingPrefix(historicalRound.id,1),{processed:0,complete:true})
  assert.equal(await prisma.pharmacyRankingDrawBatch.count({where:{campaignId:historicalRound.id}}),1)
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:historicalRound.id}}),7)
  assert.deepEqual(await prisma.user.findMany({where:{id:{in:[a.id,b.id]}},select:{id:true,points:true},orderBy:{id:'asc'}}),historicalBalances)
  assert.equal(await prisma.pointLog.count({where:{pharmacyDrawId:{in:[...historicalA.body.data.draws,...historicalB.body.data.draws,...capturedLater.body.data.draws].map((x:{id:string})=>x.id)}}}),historicalLogCount)
  assert.deepEqual(await backfillPharmacyRankingPeriod(historicalRound.id,1),{processed:1,complete:false})
  assert.deepEqual(await backfillPharmacyRankingPeriod(historicalRound.id,1),{processed:1,complete:false})
  assert.deepEqual(await backfillPharmacyRankingPeriod(historicalRound.id,1),{processed:0,complete:true})
  assert.deepEqual(await backfillPharmacyRankingPeriod(historicalRound.id,1),{processed:0,complete:true})
  assert.equal(await projectPharmacyRankingBatch(laterEvent.id),'APPLIED')
  await assert.rejects(rollbackHistoricalPharmacyRankingPrefix(historicalRound.id,1),/PUBLISHED_OR_CONSUMED/)
  process.env.ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED='0'
  const historicalStats=await prisma.pharmacyRankingUserPeriod.findMany({where:{campaignId:historicalRound.id},orderBy:{actualDraws:'desc'}})
  assert.deepEqual(historicalStats.map(row=>[row.actualDraws,row.blackScore]),[[5,5],[2,2]])
  assert.deepEqual(await prisma.user.findMany({where:{id:{in:[a.id,b.id]}},select:{id:true,points:true},orderBy:{id:'asc'}}),historicalBalances)
  assert.equal(await prisma.pointLog.count({where:{pharmacyDrawId:{in:[...historicalA.body.data.draws,...historicalB.body.data.draws,...capturedLater.body.data.draws].map((x:{id:string})=>x.id)}}}),historicalLogCount)
  // Final boards use the same committed source, with competition ties and no new ledger writes.
  const {settlePharmacyRankingPeriod}=await import('../lib/pharmacy-ranking-settlement')
  assert.equal(await settlePharmacyRankingPeriod(historicalRound.id),'NOT_ENDED')
  for(let i=0;i<2;i++)assert.equal((await post(loser.token,{campaignId:historicalRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200)
  const tieEvents=await prisma.pharmacyRankingDrawBatch.findMany({where:{campaignId:historicalRound.id,userId:loser.id},orderBy:{firstOrdinal:'asc'}})
  assert.equal(tieEvents.length,2)
  const ended=await prisma.pharmacyCampaign.update({where:{id:historicalRound.id},data:{status:'ENDED'}})
  const afterGrace=new Date(ended.updatedAt.getTime()+61_000)
  assert.equal(await settlePharmacyRankingPeriod(historicalRound.id,afterGrace),'WAITING_EVENTS')
  for(const event of tieEvents)assert.equal(await projectPharmacyRankingBatch(event.id),'APPLIED')
  const scope=[a.id,b.id,loser.id,winner.id]
  const beforeSeal=await prisma.user.findMany({where:{id:{in:scope}},select:{id:true,points:true},orderBy:{id:'asc'}})
  const beforeSealLogs=await prisma.pointLog.count({where:{userId:{in:scope}}})
  const sealed=await Promise.all([settlePharmacyRankingPeriod(historicalRound.id,afterGrace),settlePharmacyRankingPeriod(historicalRound.id,afterGrace)])
  assert.deepEqual(sealed.sort(),['SEALED','SETTLED'])
  const board=await prisma.pharmacyRankingSettlement.findMany({where:{campaignId:historicalRound.id},orderBy:[{rank:'asc'},{userId:'asc'}]})
  assert.deepEqual(board.map(row=>[row.kind,row.score,row.rank,row.points,row.complete]),[['BLACK',5,1,100,false],['BLACK',2,2,90,false],['BLACK',2,2,90,false]])
  assert.equal(await settlePharmacyRankingPeriod(historicalRound.id,afterGrace),'SEALED')
  const limitedEnded=await prisma.pharmacyCampaign.update({where:{id:limitedRound.id},data:{status:'ENDED'}})
  assert.equal(await settlePharmacyRankingPeriod(limitedRound.id,new Date(limitedEnded.updatedAt.getTime()+61_000)),'SETTLED')
  const lockedBoards=await prisma.pharmacyRankingSettlement.findMany({where:{campaignId:limitedRound.id},orderBy:{kind:'asc'}})
  assert.deepEqual(lockedBoards.map(row=>[row.kind,row.score,row.rank,row.points,row.complete]),[['BLACK',1,1,100,true],['FORTUNE',1,1,100,true]])
  assert.deepEqual(await prisma.user.findMany({where:{id:{in:scope}},select:{id:true,points:true},orderBy:{id:'asc'}}),beforeSeal)
  assert.equal(await prisma.pointLog.count({where:{userId:{in:scope}}}),beforeSealLogs)
  assert.equal((await post(winner.token,body,true)).status,200,'sealed history still supports committed receipt')
  assert.equal((await post(winner.token,{...body,idempotencyKey:randomUUID()})).status,400,'ended sealed period cannot add new results')
  // A newly scheduled period freezes real formal targets at opening, even with zero draws.
  const {captureDuePharmacyRankingPeriods}=await import('../lib/pharmacy-ranking-worker')
  const {createPharmacyPrize,disablePharmacyPrize,savePharmacyPrizeProbabilities,PharmacyError}=await import('../lib/pharmacy')
  const firstBadge=await prisma.badge.create({data:{name:'Frozen QA target',code:'HTTP_TARGET_A',slug:'http-target-a'}})
  const newBadge=await prisma.badge.create({data:{name:'Added QA target',code:'HTTP_TARGET_B',slug:'http-target-b'}})
  const scheduled=await prisma.pharmacyCampaign.create({data:{title:'HTTP target guard fixture',status:'SCHEDULED',drawCost:7,
    startsAt:new Date(Date.now()+3600_000),endsAt:new Date(Date.now()+7200_000),PharmacyPrize:{create:[{type:'BADGE',badgeId:firstBadge.id,weight:100},{type:'POINTS',name:'QA points',rewardAmount:13,weight:100}]}}})
  await captureDuePharmacyRankingPeriods()
  assert.equal(await prisma.pharmacyRankingPeriod.count({where:{campaignId:scheduled.id}}),0,'no snapshot before scheduled start')
  await prisma.pharmacyCampaign.update({where:{id:scheduled.id},data:{startsAt:new Date(Date.now()-1000)}})
  assert.ok(await captureDuePharmacyRankingPeriods()>=1)
  const frozen=await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId:scheduled.id}})
  assert.deepEqual(frozen.targets,[{badgeId:firstBadge.id,hidden:false,limited:false}])
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:scheduled.id}}),0)
  const add={operatorId:a.id,campaignId:scheduled.id,data:{type:'BADGE',badgeId:newBadge.id,weight:100,isHidden:true}}
  let confirmation:unknown
  await assert.rejects(createPharmacyPrize(add),error=>{
    assert.ok(error instanceof PharmacyError);assert.equal(error.code,'RANKING_TARGET_CONFIRMATION_REQUIRED');assert.equal(error.details.added,1);confirmation=error.details.confirmation;return true
  })
  assert.equal(await prisma.pharmacyPrize.count({where:{campaignId:scheduled.id}}),2,'unconfirmed actual pool change rolls back')
  await assert.rejects(createPharmacyPrize({...add,rankingConfirmation:'invalid'}),/本期已开始/)
  const added=await createPharmacyPrize({...add,rankingConfirmation:confirmation})
  assert.equal(added.badgeId,newBadge.id)
  assert.deepEqual((await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId:scheduled.id}})).targets,frozen.targets,'confirmation does not alter frozen target set')
  const original=await prisma.pharmacyPrize.findFirstOrThrow({where:{campaignId:scheduled.id,badgeId:firstBadge.id}})
  let disableConfirmation:unknown
  await assert.rejects(disablePharmacyPrize({operatorId:a.id,prizeId:original.id}),error=>{
    assert.ok(error instanceof PharmacyError);assert.equal(error.code,'RANKING_TARGET_CONFIRMATION_REQUIRED');assert.equal(error.details.unavailable,1);disableConfirmation=error.details.confirmation;return true
  })
  assert.equal((await prisma.pharmacyPrize.findUniqueOrThrow({where:{id:original.id}})).enabled,true)
  await assert.rejects(disablePharmacyPrize({operatorId:a.id,prizeId:original.id,rankingConfirmation:confirmation}),/本期已开始/)
  await disablePharmacyPrize({operatorId:a.id,prizeId:original.id,rankingConfirmation:disableConfirmation})
  const configured=await prisma.pharmacyPrize.findMany({where:{campaignId:scheduled.id}})
  await savePharmacyPrizeProbabilities({operatorId:a.id,campaignId:scheduled.id,rows:configured.map(row=>({id:row.id,weight:row.weight,enabled:row.enabled,probability:row.enabled?'50':'0'}))})
  assert.deepEqual((await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId:scheduled.id}})).targets,frozen.targets)
  assert.deepEqual(await prisma.user.findMany({where:{id:{in:scope}},select:{id:true,points:true},orderBy:{id:'asc'}}),beforeSeal)
  assert.equal(await prisma.pointLog.count({where:{userId:{in:scope}}}),beforeSealLogs)
  // Ranking DTOs via real authenticated HTTP; public boards must not expose private costs or hidden configuration.
  const rankGet=async(token:string,query:string)=>{const response=await fetch(origin+'/api/angel-gift/ranking?'+query,{headers:token?{authorization:'Bearer '+token}:{}});return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control'),vary:response.headers.get('vary')}}
  assert.equal((await rankGet(a.token,'kind=BLACK&campaignId='+limitedRound.id)).status,404)
  process.env.ANGEL_GIFT_RANKING_READ_ENABLED='1'
  assert.equal((await rankGet('invalid-token','kind=BLACK')).status,401)
  assert.equal((await rankGet('','scope=summary')).status,401)
  for(const [owner,other] of [[a,b],[b,a]]){
    const result=await rankGet(owner.token,'scope=summary&campaignId='+historicalRound.id+'&userId='+other.id)
    assert.equal(result.status,200,'native summary crosses actual Next middleware and route guard')
    assert.match(result.cache||'',/private.*no-store/)
    assert.match(result.vary||'',/Cookie/i);assert.match(result.vary||'',/Authorization/i)
    assert.deepEqual(result.body.data,{lifetimeDraws:await prisma.pharmacyDraw.count({where:{userId:owner.id}}),periodDraws:await prisma.pharmacyDraw.count({where:{userId:owner.id,campaignId:historicalRound.id}})})
  }
  console.log('NATIVE_RANKING_MIDDLEWARE_HTTP_TWO_ACCOUNT_SUMMARY=PASS')
  const sealedBoard=await rankGet(a.token,'kind=BLACK&campaignId='+historicalRound.id)
  assert.equal(sealedBoard.status,200);assert.match(sealedBoard.cache||'',/no-store/)
  assert.deepEqual(sealedBoard.body.data.rows.map((x:{rank:number,score:number})=>[x.rank,x.score]),[[1,5],[2,2],[2,2]])
  assert.equal(sealedBoard.body.data.my.rank,1)
  assert.ok(sealedBoard.body.data.rows.every((x:Record<string,unknown>)=>!('cost' in x)&&!('userId' in x)))
  const totalBoard=await rankGet(a.token,'scope=history&kind=BLACK')
  assert.equal(totalBoard.status,200)
  assert.deepEqual(totalBoard.body.data.rows.map((x:{rank:number,validDraws:number})=>[x.rank,x.validDraws]),[[1,5],[2,2],[2,2],[4,1]])
  assert.equal((await rankGet(winner.token,'scope=history&kind=BLACK')).body.data.my.validDraws,1,'extra draw after confirmed collection is excluded')
  const ownArchive=await rankGet(b.token,'scope=archive&campaignId='+historicalRound.id+'&userId='+a.id)
  assert.equal(ownArchive.status,200)
  assert.deepEqual(ownArchive.body.data.records.map((x:{actualDraws:number,cost:number})=>[x.actualDraws,x.cost]),[[2,14]])
  const firstPolicy=await import('../lib/pharmacy-ranking-policy')
  const policy=await firstPolicy.createRankingPolicy({operatorId:a.id,expectedVersion:1,pointBands:[{through:1,points:120},{through:5,points:30}]})
  assert.equal(policy?.version,2)
  assert.equal(await firstPolicy.createRankingPolicy({operatorId:b.id,expectedVersion:1,pointBands:[{through:1,points:1}]}),null)
  assert.equal((await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId:historicalRound.id}})).ruleVersion,1)
  const secretBadge=await prisma.badge.create({data:{name:'SECRET_NEVER_EXPOSE_QA',code:'HTTP_SECRET',slug:'http-secret'}})
  const hiddenPeriod=await prisma.pharmacyCampaign.create({data:{title:'HTTP hidden safe fixture',status:'SCHEDULED',drawCost:7,
    startsAt:new Date(Date.now()+1000),endsAt:new Date(Date.now()+7200_000),PharmacyPrize:{create:{type:'BADGE',badgeId:secretBadge.id,weight:100,isHidden:true}}}})
  await captureDuePharmacyRankingPeriods(new Date(Date.now()+2000))
  assert.equal((await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId:hiddenPeriod.id}})).ruleVersion,2)
  await prisma.pharmacyCampaign.update({where:{id:hiddenPeriod.id},data:{status:'ACTIVE',startsAt:new Date(Date.now()-1000)}})
  const hiddenDraw=await post(a.token,{campaignId:hiddenPeriod.id,drawCount:1,idempotencyKey:randomUUID()})
  assert.equal(hiddenDraw.status,200)
  const hiddenEvent=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{campaignId:hiddenPeriod.id}})
  assert.equal(await projectPharmacyRankingBatch(hiddenEvent.id),'APPLIED')
  const hiddenPublic=await rankGet(b.token,'kind=FORTUNE&campaignId='+hiddenPeriod.id)
  assert.equal(hiddenPublic.status,200)
  assert.equal(hiddenPublic.body.data.rows[0].progress,null)
  assert.ok(!JSON.stringify(hiddenPublic.body.data).includes(secretBadge.id)&&!JSON.stringify(hiddenPublic.body.data).includes('SECRET_NEVER_EXPOSE_QA'))
  const hiddenMy=await rankGet(a.token,'kind=FORTUNE&campaignId='+hiddenPeriod.id)
  assert.deepEqual(hiddenMy.body.data.my.progress,{collected:1,total:1})
  // Same HTTP boundary: ordinary users cannot inspect full private statistics or export.
  const adminGet=(token:string,query:string)=>fetch(origin+'/api/admin/angel-gift/ranking?'+query,{headers:{authorization:'Bearer '+token}})
  assert.equal((await adminGet(b.token,'view=stats&campaignId='+historicalRound.id)).status,403)
  assert.equal((await adminGet(b.token,'view=export&campaignId='+historicalRound.id)).status,403)
  assert.equal((await adminGet('invalid-token','view=stats')).status,401)
  const admin=await seed('SUPER_ADMIN')
  const statsResponse=await adminGet(admin.token,'view=stats&campaignId='+historicalRound.id)
  assert.equal(statsResponse.status,200);assert.match(statsResponse.headers.get('cache-control')||'',/no-store/)
  const stats=(await statsResponse.json()).data
  assert.deepEqual([stats.draws,stats.participants,stats.cost,stats.free,stats.complete,stats.incomplete,stats.unknown,stats.singles,stats.fives,stats.tens,stats.reconciled],[9,3,63,0,0,3,0,4,1,0,true])
  const fullBoardResponse=await adminGet(admin.token,'view=participants&kind=BLACK&campaignId='+historicalRound.id)
  assert.equal(fullBoardResponse.status,200)
  const fullBoard=(await fullBoardResponse.json()).data
  assert.deepEqual(fullBoard.rows.map((x:{rank:number;score:number})=>[x.rank,x.score]),[[1,5],[2,2],[2,2]])
  const searchedResponse=await adminGet(admin.token,'view=participants&kind=BLACK&campaignId='+historicalRound.id+'&search='+b.id)
  assert.equal(searchedResponse.status,200)
  const searched=(await searchedResponse.json()).data
  assert.equal(searched.total,1);assert.equal(searched.rows[0].rank,2);assert.equal(searched.rows[0].cost,14)
  const exported=await adminGet(admin.token,'view=export&campaignId='+historicalRound.id)
  assert.equal(exported.status,200);assert.match(exported.headers.get('content-type')||'',/text\/csv/)
  assert.equal((await exported.text()).trim().split(/\r?\n/).length,4)
  const {rankingParticipantsCsv}=await import('../lib/pharmacy-ranking-admin')
  assert.match(rankingParticipantsCsv([{...searched.rows[0],nickname:'=2+2'}]),/"'=2\+2"/)
  const secretAdmin=await adminGet(admin.token,'view=stats&campaignId='+hiddenPeriod.id)
  assert.equal(secretAdmin.status,200)
  const secretStats=(await secretAdmin.json()).data
  assert.ok(secretStats.badgeStats.some((x:{badgeId:string;awards:number;owners:number})=>x.badgeId===secretBadge.id&&x.awards===1&&x.owners===1))
  // A real sealed-statistics correction is rederived, never an arbitrary rank edit.
  const {repairSealedPharmacyRankingUser}=await import('../lib/pharmacy-ranking-repair')
  const repairInput={operatorId:admin.id,userId:b.id,campaignId:historicalRound.id,reason:'Isolated synthetic ranking projection corruption QA'}
  await assert.rejects(repairSealedPharmacyRankingUser(repairInput),/REPAIR_DISABLED/)
  process.env.ANGEL_GIFT_RANKING_READ_ENABLED='0'
  process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED='1'
  await assert.rejects(repairSealedPharmacyRankingUser({...repairInput,operatorId:loser.id}),/REPAIR_FORBIDDEN/)
  assert.equal((await repairSealedPharmacyRankingUser(repairInput)).status,'NO_CHANGE')
  // Corrupt only synthetic derived stats; the committed draw and monetary source remains unchanged.
  await prisma.pharmacyRankingUserPeriod.update({where:{campaignId_userId:{campaignId:historicalRound.id,userId:b.id}},data:{blackScore:3}})
  await prisma.pharmacyRankingSettlement.update({where:{campaignId_kind_userId:{campaignId:historicalRound.id,kind:'BLACK',userId:b.id}},data:{score:3,rank:1,points:100}})
  const sourceBefore=await prisma.pharmacyDraw.findMany({where:{campaignId:historicalRound.id},orderBy:{id:'asc'}})
  const balancesBeforeRepair=await prisma.user.findMany({where:{id:{in:scope}},select:{id:true,points:true},orderBy:{id:'asc'}})
  const ledgerBeforeRepair=await prisma.pointLog.count({where:{userId:{in:scope}}})
  const previewRepair=await repairSealedPharmacyRankingUser(repairInput)
  assert.equal(previewRepair.status,'PREVIEW')
  if(previewRepair.status!=='PREVIEW')throw Error('Expected independently computed repair preview')
  await assert.rejects(repairSealedPharmacyRankingUser({...repairInput,confirmation:'bad-preview'}),/CONFIRMATION_CHANGED/)
  assert.equal((await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:historicalRound.id,userId:b.id}}})).blackScore,3)
  const appliedRepair=await repairSealedPharmacyRankingUser({...repairInput,confirmation:previewRepair.confirmation})
  assert.equal(appliedRepair.status,'APPLIED')
  const repairedBoard=await prisma.pharmacyRankingSettlement.findMany({where:{campaignId:historicalRound.id},orderBy:[{rank:'asc'},{userId:'asc'}]})
  assert.deepEqual(repairedBoard.map(row=>[row.kind,row.score,row.rank,row.points,row.complete]),[['BLACK',5,1,100,false],['BLACK',2,2,90,false],['BLACK',2,2,90,false]])
  assert.deepEqual(await prisma.pharmacyDraw.findMany({where:{campaignId:historicalRound.id},orderBy:{id:'asc'}}),sourceBefore)
  assert.deepEqual(await prisma.user.findMany({where:{id:{in:scope}},select:{id:true,points:true},orderBy:{id:'asc'}}),balancesBeforeRepair)
  assert.equal(await prisma.pointLog.count({where:{userId:{in:scope}}}),ledgerBeforeRepair)
  assert.equal(await prisma.adminAction.count({where:{adminId:admin.id,targetType:'PHARMACY_RANKING_RECONSTRUCTION',targetId:historicalRound.id,targetUserId:b.id}}),1)
  assert.equal((await repairSealedPharmacyRankingUser({...repairInput,confirmation:previewRepair.confirmation})).status,'NO_CHANGE')
  process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED='0'
  process.env.ANGEL_GIFT_RANKING_READ_ENABLED='1'
  // Actual legacy results with proven complete membership but ambiguous first
  // completion use the total, never an invented ordinal.
  const legacyBadge=await prisma.badge.create({data:{name:'Legacy QA confirmed target',code:'HTTP_LEGACY_ACTUAL',slug:'http-legacy-actual'}})
  const fallbackRound=await prisma.pharmacyCampaign.create({data:{title:'HTTP legacy actual fallback',status:'ACTIVE',drawCost:7,...window,
    PharmacyPrize:{create:{type:'BADGE',badgeId:legacyBadge.id,weight:100,createdAt:new Date(window.startsAt.getTime()-1000),updatedAt:new Date(window.startsAt.getTime()-1000)}}}})
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='0'
  for(let i=0;i<2;i++){assert.equal((await post(a.token,{campaignId:fallbackRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200);await new Promise(resolve=>setTimeout(resolve,5))}
  assert.equal((await post(b.token,{campaignId:fallbackRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200)
  assert.equal((await initializeHistoricalPharmacyRankingPeriod(fallbackRound.id)).evidence,'VERIFIED')
  await backfillPharmacyRankingPeriod(fallbackRound.id,25)
  assert.equal((await backfillPharmacyRankingPeriod(fallbackRound.id,25)).complete,true)
  const fallbackProjection=await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:fallbackRound.id,userId:a.id}}})
  assert.deepEqual([fallbackProjection.evidence,fallbackProjection.actualDraws,fallbackProjection.collected,fallbackProjection.completionOrdinal,fallbackProjection.fortuneScore],['HISTORICAL_INCOMPLETE',2,1,null,null])
  const fallbackBefore=await prisma.user.findMany({where:{id:{in:[a.id,b.id]}},select:{id:true,points:true},orderBy:{id:'asc'}})
  const fallbackEnded=await prisma.pharmacyCampaign.update({where:{id:fallbackRound.id},data:{status:'ENDED'}})
  assert.equal(await settlePharmacyRankingPeriod(fallbackRound.id,new Date(fallbackEnded.updatedAt.getTime()+61000)),'SETTLED')
  const fallbackBoard=await rankGet(a.token,'kind=FORTUNE&campaignId='+fallbackRound.id)
  assert.equal(fallbackBoard.status,200);assert.equal(fallbackBoard.body.data.my.rank,2);assert.equal(fallbackBoard.body.data.my.score,2);assert.equal(fallbackBoard.body.data.my.historicalActual,true);assert.equal(fallbackBoard.body.data.my.complete,true)
  assert.deepEqual(fallbackBoard.body.data.rows.map((x:{score:number;rank:number;historicalActual:boolean})=>[x.score,x.rank,x.historicalActual]),[[1,1,false],[2,2,true]])
  const blackFallback=await rankGet(a.token,'kind=BLACK&campaignId='+fallbackRound.id)
  assert.equal(blackFallback.body.data.my.rank,1)
  assert.deepEqual(await prisma.user.findMany({where:{id:{in:[a.id,b.id]}},select:{id:true,points:true},orderBy:{id:'asc'}}),fallbackBefore)
  const persistedLegacy=await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:fallbackRound.id,userId:a.id}}})
  assert.equal(persistedLegacy.completionOrdinal,null);assert.equal(persistedLegacy.completedAt,null)
  const historyOwn=await rankGet(a.token,'scope=history&kind=FORTUNE&page=2')
  assert.equal(historyOwn.status,200);assert.ok(historyOwn.body.data.my.rank>0);assert.equal(historyOwn.body.data.my.validDraws,2);assert.equal(historyOwn.body.data.my.historicalActualPeriods,1)
  assert.equal(historyOwn.body.data.rows.length,0,'personal rank is independent of displayed page')
  const histAdmin=await adminGet(admin.token,'view=participants&kind=FORTUNE&campaignId='+fallbackRound.id)
  assert.equal(histAdmin.status,200)
  assert.deepEqual((await histAdmin.json()).data.rows.map((r:{rank:number;score:number})=>[r.rank,r.score]),[[1,1],[2,2]])
  // Unknown target membership never creates an official Fortune completion.
  const unknownRound=await prisma.pharmacyCampaign.create({data:{title:'HTTP unknown historical targets',status:'ACTIVE',drawCost:7,...window,PharmacyPrize:{create:{type:'POINTS',name:'Unknown old target',weight:100,rewardAmount:13}}}})
  assert.equal((await post(a.token,{campaignId:unknownRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200)
  assert.equal((await initializeHistoricalPharmacyRankingPeriod(unknownRound.id)).evidence,'HISTORICAL_INCOMPLETE')
  await backfillPharmacyRankingPeriod(unknownRound.id,25);assert.equal((await backfillPharmacyRankingPeriod(unknownRound.id,25)).complete,true)
  const unknownEnded=await prisma.pharmacyCampaign.update({where:{id:unknownRound.id},data:{status:'ENDED'}})
  assert.equal(await settlePharmacyRankingPeriod(unknownRound.id,new Date(unknownEnded.updatedAt.getTime()+61000)),'SETTLED')
  const unknownBlack=await rankGet(a.token,'kind=BLACK&campaignId='+unknownRound.id)
  assert.deepEqual([unknownBlack.body.data.my.rank,unknownBlack.body.data.my.score,unknownBlack.body.data.my.complete,unknownBlack.body.data.my.historicalActual],[1,1,null,true])
  const unknownFortune=await rankGet(a.token,'kind=FORTUNE&campaignId='+unknownRound.id)
  assert.equal(unknownFortune.body.data.my.rank,null);assert.equal(unknownFortune.body.data.my.rankReason,'HISTORICAL_INCOMPLETE');assert.equal(unknownFortune.body.data.reference,true);assert.equal(unknownFortune.body.data.rows.length,0);assert.equal(unknownFortune.body.data.my.referenceRank,1)
  // An ended duplicate with no committed draws must be omitted from the public
  // selector. Older direct links fall back to a genuine archive; source remains.
  const emptyArchive=await prisma.pharmacyCampaign.create({data:{title:'HTTP empty duplicate historical campaign',status:'ENDED',drawCost:7,...window}})
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:emptyArchive.id}}),0)
  for(const kind of ['FORTUNE','BLACK']){
    const emptyLink=await rankGet(a.token,'kind='+kind+'&campaignId='+emptyArchive.id)
    assert.equal(emptyLink.status,200)
    assert.ok(emptyLink.body.data.current?.id!==emptyArchive.id)
    assert.ok(!emptyLink.body.data.periods.some((p:{id:string})=>p.id===emptyArchive.id))
    assert.ok(emptyLink.body.data.periods.some((p:{id:string})=>p.id===fallbackRound.id))
    assert.ok(emptyLink.body.data.periods.some((p:{id:string})=>p.id===unknownRound.id),'real source draw remains visible even if the Fortune reference cohort has no multi-draw candidates')
  }
  assert.equal(await prisma.pharmacyCampaign.count({where:{id:emptyArchive.id}}),1)
  // Unknown archived target set: real distinct reward acquisition, not one lucky draw,
  // controls the reference cohort. A high draw count with fewer badges never wins Fortune.
  const [firstOnly,repeatOnly,collector]=await Promise.all([seed(),seed(),seed()])
  const [oldOne,oldTwo]=await Promise.all([
    prisma.badge.create({data:{name:'Old award A',code:'HTTP_REFCOLL_A',slug:'http-refcoll-a'}}),
    prisma.badge.create({data:{name:'Old award B',code:'HTTP_REFCOLL_B',slug:'http-refcoll-b'}}),
  ])
  const collectionRound=await prisma.pharmacyCampaign.create({data:{title:'HTTP real collection reference',status:'ACTIVE',drawCost:7,...window,
    PharmacyPrize:{create:[{type:'BADGE',badgeId:oldOne.id,weight:100},{type:'BADGE',badgeId:oldTwo.id,weight:100,enabled:false}]}}})
  const refDraw=async (token:string)=>{assert.equal((await post(token,{campaignId:collectionRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200);await new Promise(resolve=>setTimeout(resolve,8))}
  await refDraw(firstOnly.token);await refDraw(collector.token)
  for(let i=0;i<3;i++)await refDraw(repeatOnly.token)
  await prisma.pharmacyPrize.updateMany({where:{campaignId:collectionRound.id,badgeId:oldOne.id},data:{enabled:false}})
  await prisma.pharmacyPrize.updateMany({where:{campaignId:collectionRound.id,badgeId:oldTwo.id},data:{enabled:true}})
  await refDraw(collector.token)
  await prisma.pharmacyPrize.updateMany({where:{campaignId:collectionRound.id,badgeId:oldOne.id},data:{enabled:true,weight:50}})
  await prisma.pharmacyPrize.updateMany({where:{campaignId:collectionRound.id,badgeId:oldTwo.id},data:{weight:50}})
  await prisma.pharmacyCampaign.update({where:{id:collectionRound.id},data:{status:'ENDED'}})
  assert.equal((await initializeHistoricalPharmacyRankingPeriod(collectionRound.id)).evidence,'HISTORICAL_INCOMPLETE')
  await backfillPharmacyRankingPeriod(collectionRound.id,25);assert.equal((await backfillPharmacyRankingPeriod(collectionRound.id,25)).complete,true)
  assert.equal(await settlePharmacyRankingPeriod(collectionRound.id,new Date(Date.now()+61000)),'SETTLED')
  const refBoard=await rankGet(firstOnly.token,'kind=FORTUNE&campaignId='+collectionRound.id)
  assert.equal(refBoard.status,200);assert.equal(refBoard.body.data.reference,true)
  assert.deepEqual(refBoard.body.data.rows.map((r:{score:number;rank:number;complete:boolean|null})=>[r.score,r.rank,r.complete]),[[2,1,null]])
  assert.equal(refBoard.body.data.my.referenceRank,3);assert.equal(refBoard.body.data.my.score,1)
  const collectorView=await rankGet(collector.token,'kind=FORTUNE&campaignId='+collectionRound.id)
  assert.equal(collectorView.body.data.my.referenceRank,1)
  assert.equal(collectorView.body.data.my.complete,null)
  assert.deepEqual(collectorView.body.data.my.progress,{collected:2,total:2,basis:'OWNERSHIP',ownedComplete:true})
  assert.deepEqual(refBoard.body.data.rows[0].progress,{collected:2,total:2,basis:'OWNERSHIP',ownedComplete:true})
  assert.equal(refBoard.body.data.stats.periodOwnedComplete,1)
  assert.equal(refBoard.body.data.stats.periodComplete,0,'current ownership is never sealed historical proof')
  await prisma.userBadge.updateMany({where:{userId:collector.id,badgeId:oldTwo.id},data:{isHidden:true}})
  const hiddenForOther=await rankGet(firstOnly.token,'kind=FORTUNE&campaignId='+collectionRound.id)
  assert.deepEqual(hiddenForOther.body.data.rows[0].progress,{collected:1,total:2,basis:'OWNERSHIP',ownedComplete:null})
  const hiddenSelf=await rankGet(collector.token,'kind=FORTUNE&campaignId='+collectionRound.id)
  assert.deepEqual(hiddenSelf.body.data.my.progress,{collected:2,total:2,basis:'OWNERSHIP',ownedComplete:true})
  assert.equal(hiddenSelf.body.data.my.referenceRank,1,'private ownership display never changes rank')
  const recoveredHistory=await rankGet(collector.token,'scope=history&kind=FORTUNE')
  assert.equal(recoveredHistory.status,200);assert.equal(recoveredHistory.body.data.my.listed,1);assert.equal(recoveredHistory.body.data.my.participated,1);assert.equal(recoveredHistory.body.data.my.validDraws,2);assert.ok(recoveredHistory.body.data.my.rank>0)
  assert.ok(recoveredHistory.body.data.rows.every((r:{points:number})=>r.points===0),'new total does not use legacy points')
  const incompleteHistory=await rankGet(firstOnly.token,'scope=history&kind=FORTUNE');assert.equal(incompleteHistory.body.data.my.listed,0)
  const recoveredArchive=await rankGet(collector.token,'scope=archive');assert.equal(recoveredArchive.body.data.completed,1);assert.equal(recoveredArchive.body.data.records[0].completionOrdinal,null);assert.equal(recoveredArchive.body.data.records[0].complete,true)
  const blackCollection=await rankGet(collector.token,'kind=BLACK&campaignId='+collectionRound.id)
  assert.equal(blackCollection.body.data.my.rank,2,'ordinary eligible BLACK results remain unchanged')
  // Real cross-round inventory read and recycle, using a fresh account.
  const cabinetOwner = await seed(), cabinetOther = await seed()
  const cabinetPublic = await prisma.badge.create({data:{name:'Public cabinet QA',slug:'public-cabinet-qa',code:'PUBLIC_CABINET_QA'}})
  const cabinetSecret = await prisma.badge.create({data:{name:'Hidden cabinet QA',slug:'hidden-cabinet-qa',code:'HIDDEN_CABINET_QA'}})
  const cabinetCurrent = await prisma.pharmacyCampaign.create({data:{title:'Current inventory QA',status:'ACTIVE',drawCost:7,...window,duplicateRecycleEnabled:true,duplicateRecycleRequired:3,duplicateRecycleReward:27,PharmacyPrize:{create:[{type:'BADGE',badgeId:cabinetPublic.id,weight:50},{type:'BADGE',badgeId:cabinetSecret.id,weight:50,isHidden:true}]}}})
  const cabinetPast = await prisma.pharmacyCampaign.create({data:{title:'Past inventory QA',status:'ENDED',drawCost:7,duplicateRecycleEnabled:true,duplicateRecycleRequired:2,duplicateRecycleReward:13,recycleAfterEndEnabled:true}})
  const cabinetClosed = await prisma.pharmacyCampaign.create({data:{title:'Closed inventory QA',status:'ENDED',drawCost:7,duplicateRecycleEnabled:true,duplicateRecycleRequired:1,duplicateRecycleReward:99,recycleAfterEndEnabled:false}})
  await prisma.userBadge.createMany({data:[cabinetPublic,cabinetSecret].map(badge=>({userId:cabinetOwner.id,badgeId:badge.id}))})
  await prisma.pharmacyDuplicateInventory.createMany({data:[
    {userId:cabinetOwner.id,campaignId:cabinetCurrent.id,sourceBadgeId:cabinetPublic.id,quantity:1},
    {userId:cabinetOwner.id,campaignId:cabinetPast.id,sourceBadgeId:cabinetPublic.id,quantity:5},
    {userId:cabinetOwner.id,campaignId:cabinetPast.id,sourceBadgeId:cabinetSecret.id,quantity:0},
    {userId:cabinetOwner.id,campaignId:cabinetClosed.id,sourceBadgeId:cabinetSecret.id,quantity:3},
    {userId:cabinetOther.id,campaignId:cabinetPast.id,sourceBadgeId:cabinetPublic.id,quantity:9},
  ]})
  const readCabinetPage=async(token?:string)=>{
    const r=await fetch(origin+'/api/angel-gift?campaignId='+cabinetCurrent.id,{headers:token?{authorization:'Bearer '+token}:{}})
    assert.equal(r.status,200);assert.match(r.headers.get('cache-control')||'',/private, no-store/)
    return (await r.json()).data
  }
  const ownerCabinet=await readCabinetPage(cabinetOwner.token)
  assert.equal(ownerCabinet.duplicate.total,1);assert.equal(ownerCabinet.duplicate.recyclableCount,0)
  const pastEntry=ownerCabinet.duplicateArchive.find((x:{campaignId:string})=>x.campaignId===cabinetPast.id)
  assert.equal(pastEntry.total,5);assert.equal(pastEntry.recyclableCount,4);assert.equal(pastEntry.recyclableReward,26)
  assert.deepEqual(pastEntry.byBadge.map((x:{quantity:number})=>x.quantity),[5])
  const closedEntry=ownerCabinet.duplicateArchive.find((x:{campaignId:string})=>x.campaignId===cabinetClosed.id)
  assert.equal(closedEntry.total,3);assert.equal(closedEntry.recycleEnabled,false);assert.equal(closedEntry.recyclableReward,0)
  const publicBadges=ownerCabinet.campaign.collection.visibleBadges.filter((x:{isHidden:boolean;isReward?:boolean;visibility:string})=>!x.isHidden&&!x.isReward&&x.visibility==='PUBLIC')
  assert.equal(publicBadges.length,1);assert.equal(publicBadges[0].isOwned,true)
  assert.equal(ownerCabinet.campaign.collection.collectionComplete,true)
  const otherCabinet=await readCabinetPage(cabinetOther.token)
  assert.equal(otherCabinet.duplicate.total,0);assert.deepEqual(otherCabinet.duplicateArchive.map((x:{total:number})=>x.total),[9])
  assert.doesNotMatch(JSON.stringify(otherCabinet),/Hidden cabinet QA|Closed inventory QA/)
  // The raw socket fixture bypasses Next request-scoped Cookies. Check the
  // anonymous production projection directly, and still exercise invalid bearer
  // rejection via the real HTTP route (both authenticated owners tested above).
  const { getPharmacyPageData } = await import('../lib/pharmacy')
  assert.deepEqual((await getPharmacyPageData(null,cabinetCurrent.id)).duplicateArchive,[])
  assert.equal((await fetch(origin+'/api/angel-gift?campaignId='+cabinetCurrent.id,{headers:{authorization:'Bearer invalid-token'}})).status,401)
  const recycleRequest=async(campaignId:string,key:string)=>{
    const r=await fetch(origin+'/api/angel-gift/recycle/all',{method:'POST',headers:{authorization:'Bearer '+cabinetOwner.token,'content-type':'application/json'},body:JSON.stringify({campaignId,idempotencyKey:key})})
    return {status:r.status,data:(await r.json()).data}
  }
  const beforeRecycle=(await prisma.user.findUniqueOrThrow({where:{id:cabinetOwner.id}})).points
  const denied=await recycleRequest(cabinetClosed.id,randomUUID());assert.notEqual(denied.status,200)
  const historicalRecycleKey=randomUUID()
  const accepted=await recycleRequest(cabinetPast.id,historicalRecycleKey);assert.equal(accepted.status,200);assert.equal(accepted.data.recycledCount,4);assert.equal(accepted.data.rewardAmount,26)
  const repeated=await recycleRequest(cabinetPast.id,historicalRecycleKey);assert.equal(repeated.status,200);assert.equal(repeated.data.duplicateRequest,true)
  const refreshed=await readCabinetPage(cabinetOwner.token)
  assert.equal(refreshed.duplicate.total,1)
  assert.equal(refreshed.duplicateArchive.find((x:{campaignId:string})=>x.campaignId===cabinetPast.id).total,1)
  assert.equal(refreshed.duplicateArchive.find((x:{campaignId:string})=>x.campaignId===cabinetClosed.id).total,3)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:cabinetOwner.id}})).points,beforeRecycle+26)
  assert.equal((await readCabinetPage(cabinetOther.token)).duplicateArchive[0].total,9)
  console.log('REAL_PHARMACY_CROSS_ROUND_INVENTORY_AND_RECYCLE=PASS')
  // Simulate a short pool queue behind a campaign lock: more real authenticated
  // requests than the isolated pool's 20 connections, with duplicate keys.
  // This is a controlled concurrency fixture, not a production write or benchmark.
  const pressureUsers=[]
  for(let i=0;i<24;i++)pressureUsers.push(await seed())
  await prisma.pharmacyDuplicateInventory.createMany({data:pressureUsers.map(u=>({userId:u.id,campaignId:cabinetPast.id,sourceBadgeId:cabinetPublic.id,quantity:4}))})
  let notifyLocked!:()=>void
  const locked=new Promise<void>(resolve=>{notifyLocked=resolve})
  let releaseLock!:()=>void
  const released=new Promise<void>(resolve=>{releaseLock=resolve})
  const block=prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM PharmacyCampaign WHERE id=${cabinetPast.id} FOR UPDATE`
    notifyLocked()
    await released
  },{maxWait:12000,timeout:15000})
  await locked
  const releaseTimer=setTimeout(releaseLock,3500)
  try{
    const keys=pressureUsers.map(()=>randomUUID())
    const requests=pressureUsers.flatMap((u,i)=>Array.from({length:2},async()=>{
      const r=await fetch(origin+'/api/angel-gift/recycle/all',{method:'POST',headers:{authorization:'Bearer '+u.token,'content-type':'application/json'},body:JSON.stringify({campaignId:cabinetPast.id,idempotencyKey:keys[i]}),signal:AbortSignal.timeout(60000)})
      return {status:r.status,body:await r.json()}
    }))
    const results=await Promise.all(requests)
    assert.ok(results.every(r=>r.status===200||r.status===503),'only success or explicit non-start busy may occur')
    for(const [i,u] of pressureUsers.entries()){
      const replay=await fetch(origin+'/api/angel-gift/recycle/all',{method:'POST',headers:{authorization:'Bearer '+u.token,'content-type':'application/json'},body:JSON.stringify({campaignId:cabinetPast.id,idempotencyKey:keys[i]})})
      assert.equal(replay.status,200)
      const logs=await prisma.pharmacyRecycleLog.findMany({where:{userId:u.id,campaignId:cabinetPast.id},include:{PointLogs:true}})
      assert.equal(logs.length,1);assert.equal(logs[0].requiredCount,4);assert.equal(logs[0].rewardAmount,26)
      assert.equal(logs[0].PointLogs.filter(x=>x.action==='PHARMACY_DUPLICATE_RECYCLE'&&x.points===26).length,1)
      assert.equal((await prisma.user.findUniqueOrThrow({where:{id:u.id}})).points,226)
      assert.equal((await prisma.pharmacyDuplicateInventory.findFirstOrThrow({where:{userId:u.id,campaignId:cabinetPast.id}})).quantity,0)
    }
    assert.equal((await prisma.pharmacyDuplicateInventory.findFirstOrThrow({where:{userId:cabinetOther.id,campaignId:cabinetPast.id}})).quantity,9)
    console.log('REAL_PHARMACY_RECYCLE_POOL_PRESSURE=PASS',JSON.stringify({requests:results.length,success:results.filter(r=>r.status===200).length,busy:results.filter(r=>r.status===503).length}))
  }finally{clearTimeout(releaseTimer);releaseLock();await block}


  // Matched isolated HTTP load, not a production benchmark. The same 16 synthetic accounts,
  // point-only pool, committed single draws, and request transport are used in both arms.
  const perfUsers=await Promise.all(Array.from({length:16},()=>seed()))
  const buildPerfPeriod=(title:string)=>prisma.pharmacyCampaign.create({data:{title,status:'ACTIVE',drawCost:7,...window,
    PharmacyPrize:{create:{type:'POINTS',name:'QA comparison',weight:100,rewardAmount:13}}}})
  const oldPerf=await buildPerfPeriod('HTTP capture disabled performance fixture'),newPerf=await buildPerfPeriod('HTTP capture enabled performance fixture')
  async function measure(campaignId:string){
    // Warm connection and schema before measuring matching concurrent batches.
    assert.equal((await post(perfUsers[0].token,{campaignId,drawCount:1,idempotencyKey:randomUUID()})).status,200)
    const samples:number[]=[]
    for(let i=0;i<2;i++){
      const results=await Promise.all(perfUsers.map(async user=>{const start=performance.now();const response=await post(user.token,{campaignId,drawCount:1,idempotencyKey:randomUUID()});samples.push(performance.now()-start);return response}))
      assert.ok(results.every(r=>r.status===200))
    }
    samples.sort((a,b)=>a-b)
    return {n:samples.length,p50:Math.round(samples[Math.ceil(samples.length*.5)-1]),p95:Math.round(samples[Math.ceil(samples.length*.95)-1])}
  }
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='0'
  const baselinePerf=await measure(oldPerf.id)
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='1'
  const capturePerf=await measure(newPerf.id)
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:oldPerf.id}}),33)
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:newPerf.id}}),33)
  assert.equal(await prisma.pharmacyRankingDrawBatch.count({where:{campaignId:oldPerf.id}}),0)
  assert.equal(await prisma.pharmacyRankingDrawBatch.count({where:{campaignId:newPerf.id}}),33)
  console.log('Isolated matched capture HTTP latency ms',JSON.stringify({baselinePerf,capturePerf}))
  // Fail only a material regression, not noise on a shared GitHub runner; examine measured p95 in release review.
  assert.ok(capturePerf.p95<=Math.max(baselinePerf.p95*3,baselinePerf.p95+1000),'capture adds material isolated latency')

  // Real active-period legacy completion repair: two legacy requests (1+5),
  // then captured requests. A first-complete score stays at draw 1 forever.
  const repairOwner=await seed(),repairOther=await seed()
  const repairBadge=await prisma.badge.create({data:{name:'Active legacy lock QA',code:'HTTP_ACTIVE_LEGACY_LOCK',slug:'http-active-legacy-lock'}})
  const activeRepairRound=await prisma.pharmacyCampaign.create({data:{title:'HTTP active legacy lock fixture',status:'ACTIVE',drawCost:7,...window,
   PharmacyPrize:{create:{type:'BADGE',badgeId:repairBadge.id,weight:100,createdAt:new Date(window.startsAt.getTime()-1000),updatedAt:new Date(window.startsAt.getTime()-1000)}}}})
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='0'
  assert.equal((await post(repairOwner.token,{campaignId:activeRepairRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200)
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal((await post(repairOwner.token,{campaignId:activeRepairRound.id,drawCount:5,idempotencyKey:randomUUID()})).status,200)
  assert.equal((await initializeHistoricalPharmacyRankingPeriod(activeRepairRound.id)).evidence,'VERIFIED')
  await backfillPharmacyRankingPeriod(activeRepairRound.id,25)
  assert.equal((await backfillPharmacyRankingPeriod(activeRepairRound.id,25)).complete,true)
  process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED='1'
  assert.equal((await post(repairOwner.token,{campaignId:activeRepairRound.id,drawCount:1,idempotencyKey:randomUUID()})).status,200)
  const repairEvent=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{campaignId:activeRepairRound.id,userId:repairOwner.id}})
  const {repairActiveLegacyPharmacyRankingUser}=await import('../lib/pharmacy-ranking-repair')
  const activeRepairInput={operatorId:admin.id,userId:repairOwner.id,campaignId:activeRepairRound.id,reason:'verified active legacy debit proof QA'}
  await assert.rejects(repairActiveLegacyPharmacyRankingUser(activeRepairInput),/DISABLED/)
  process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED='1'
  await assert.rejects(repairActiveLegacyPharmacyRankingUser({...activeRepairInput,operatorId:repairOther.id}),/FORBIDDEN/)
  assert.equal((await repairActiveLegacyPharmacyRankingUser(activeRepairInput)).status,'WAITING_EVENTS')
  assert.equal(await projectPharmacyRankingBatch(repairEvent.id),'APPLIED')
  const sourceActiveBefore=await prisma.pharmacyDraw.findMany({where:{campaignId:activeRepairRound.id},orderBy:{id:'asc'}})
  const activeBalanceBefore=(await prisma.user.findUniqueOrThrow({where:{id:repairOwner.id}})).points
  const activeLedgerBefore=await prisma.pointLog.count({where:{userId:repairOwner.id}})
  const activePreview=await repairActiveLegacyPharmacyRankingUser(activeRepairInput)
  assert.equal(activePreview.status,'PREVIEW')
  if(activePreview.status!=='PREVIEW')throw Error('Expected active proof')
  assert.deepEqual([activePreview.actualDraws,activePreview.completionOrdinal],[7,1])
  await assert.rejects(repairActiveLegacyPharmacyRankingUser({...activeRepairInput,confirmation:'bad'}),/CONFIRMATION_CHANGED/)
  const activeApplied=await Promise.all([repairActiveLegacyPharmacyRankingUser({...activeRepairInput,confirmation:activePreview.confirmation}),repairActiveLegacyPharmacyRankingUser({...activeRepairInput,confirmation:activePreview.confirmation})])
  assert.deepEqual(activeApplied.map(x=>x.status).sort(),['APPLIED','NO_CHANGE'])
  assert.deepEqual(await prisma.pharmacyDraw.findMany({where:{campaignId:activeRepairRound.id},orderBy:{id:'asc'}}),sourceActiveBefore)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:repairOwner.id}})).points,activeBalanceBefore)
  assert.equal(await prisma.pointLog.count({where:{userId:repairOwner.id}}),activeLedgerBefore)
  assert.equal(await prisma.adminAction.count({where:{targetType:'PHARMACY_RANKING_ACTIVE_LEGACY_RECONSTRUCTION',targetId:activeRepairRound.id,targetUserId:repairOwner.id}}),1)
  assert.equal((await post(repairOwner.token,{campaignId:activeRepairRound.id,drawCount:5,idempotencyKey:randomUUID()})).status,200)
  const newActiveEvent=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{campaignId:activeRepairRound.id,userId:repairOwner.id,processedAt:null}})
  assert.equal(await projectPharmacyRankingBatch(newActiveEvent.id),'APPLIED')
  const activeLocked=await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:activeRepairRound.id,userId:repairOwner.id}}})
  assert.deepEqual([activeLocked.actualDraws,activeLocked.completionOrdinal,activeLocked.fortuneScore,activeLocked.blackScore],[12,1,1,1])
  for(const kind of ['FORTUNE','BLACK']){
   const result=await rankGet(repairOwner.token,'kind='+kind+'&campaignId='+activeRepairRound.id)
   assert.equal(result.status,200);assert.equal(result.body.data.my.score,1);assert.equal(result.body.data.my.actualDraws,12);assert.equal(result.body.data.my.locked,true)
  }
  process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED='0'
  console.log('REAL_ACTIVE_LEGACY_FIRST_COMPLETION_LOCK_AND_AUDIT=PASS')

  // Voided draws keep their original receipts and debit evidence, but may never be replayed or counted.
  const voidOwner=await seed()
  const voidBadge=await prisma.badge.create({data:{name:'Incident QA',code:'HTTP_VOID_QA',slug:'http-void-qa'}})
  const voidRound=await prisma.pharmacyCampaign.create({data:{title:'HTTP void fixture',status:'ACTIVE',drawCost:7,...window,dailyDrawLimit:1,totalDrawLimit:1,
    PharmacyPrize:{create:{type:'BADGE',badgeId:voidBadge.id,weight:100}}}})
  const voidRequest={campaignId:voidRound.id,drawCount:1,idempotencyKey:randomUUID()}
  assert.equal((await post(voidOwner.token,voidRequest)).status,200)
  const voidDraw=await prisma.pharmacyDraw.findFirstOrThrow({where:{campaignId:voidRound.id,userId:voidOwner.id}})
  const voidBatch=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{campaignId:voidRound.id,userId:voidOwner.id}})
  assert.equal(await projectPharmacyRankingBatch(voidBatch.id),'APPLIED')
  const {revokeBadgeAcquisitionSource}=await import('../lib/badge-service')
  const {awardRegistrationFee}=await import('../lib/registration-fee')
  const voidAt=new Date()
  await prisma.$transaction(async tx=>{
    await revokeBadgeAcquisitionSource({userId:voidOwner.id,badgeId:voidBadge.id,sourceType:'ANGEL_GIFT',sourceId:voidDraw.id,transaction:tx,deferOwnershipRecheck:true})
    await awardRegistrationFee(tx,{userId:voidOwner.id,requestedAmount:7,action:'ADMIN_ADJUST',reason:'isolated void QA',businessKey:'http-void-qa:'+voidDraw.id})
    await tx.pharmacyDraw.update({where:{id:voidDraw.id},data:{voidedAt:voidAt,voidReason:'QA',rankingNamespace:'QA_VOID'}})
    await tx.pharmacyRankingDrawBatch.update({where:{id:voidBatch.id},data:{voidedAt:voidAt,voidReason:'QA',rankingNamespace:'QA_VOID'}})
    await tx.pharmacyRankingUserPeriod.delete({where:{campaignId_userId:{campaignId:voidRound.id,userId:voidOwner.id}}})
  })
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:voidOwner.id}})).points,200)
  assert.equal(await prisma.pointLog.count({where:{pharmacyDrawId:voidDraw.id,action:'PHARMACY_DRAW_COST'}}),1,'original debit is retained')
  const voidReplay=await post(voidOwner.token,voidRequest);assert.equal(voidReplay.status,409);assert.equal(voidReplay.body.code,'DRAW_RESULT_VOIDED')
  const {readCommittedPharmacyDraw,getPharmacyHistoryPage}=await import('../lib/pharmacy')
  await assert.rejects(readCommittedPharmacyDraw({...voidRequest,userId:voidOwner.id}),{code:'DRAW_RESULT_VOIDED'})
  const voidReceipt=await post(voidOwner.token,voidRequest,true);assert.equal(voidReceipt.status,409);assert.equal(voidReceipt.body.code,'DRAW_RESULT_VOIDED')
  const mismatchedVoid=await post(voidOwner.token,{...voidRequest,drawCount:5},true);assert.equal(mismatchedVoid.status,409);assert.equal(mismatchedVoid.body.code,'IDEMPOTENCY_KEY_INVALID')
  const crossAccountVoid=await post(loser.token,voidRequest,true);assert.equal(crossAccountVoid.status,404);assert.equal(crossAccountVoid.body.code,'DRAW_RESULT_PENDING')
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:voidOwner.id}})).points,200,'terminal receipt and old replay never charge')
  assert.equal((await getPharmacyHistoryPage(voidOwner.id,voidRound.id)).items.length,0)
  assert.equal(await projectPharmacyRankingBatch(voidBatch.id),'VOIDED')
  const newRequest={...voidRequest,idempotencyKey:randomUUID()}
  assert.equal((await post(voidOwner.token,newRequest)).status,200,'void does not consume same-day or total limit')
  const replacement=await prisma.pharmacyDraw.findFirstOrThrow({where:{campaignId:voidRound.id,userId:voidOwner.id,voidedAt:null}})
  assert.equal(replacement.rankingOrdinal,1)
  assert.equal(voidDraw.rankingOrdinal,1)
  assert.notEqual(replacement.id,voidDraw.id)
  const replacementBatch=await prisma.pharmacyRankingDrawBatch.findFirstOrThrow({where:{campaignId:voidRound.id,userId:voidOwner.id,voidedAt:null}})
  assert.equal(replacementBatch.firstOrdinal,1)
  assert.equal(await projectPharmacyRankingBatch(replacementBatch.id),'APPLIED')
  const validPeriod=await prisma.pharmacyRankingUserPeriod.findUniqueOrThrow({where:{campaignId_userId:{campaignId:voidRound.id,userId:voidOwner.id}}})
  assert.deepEqual([validPeriod.actualDraws,validPeriod.completionOrdinal],[1,1])
  assert.equal((await getPharmacyHistoryPage(voidOwner.id,voidRound.id)).items.filter(x=>x.kind==='DRAW').length,1)
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:voidRound.id}}),2,'both original and new receipts remain preserved')
  console.log('VOIDED_RECEIPT_REPLAY_AND_NEW_ORDINAL_QA=PASS')

  await prisma.mobileAuthSession.update({ where: { id: loser.sessionId }, data: { revokedAt: new Date() } })
  assert.equal((await post(loser.token, body, true)).status, 401)
  assert.equal((await rankGet(loser.token,'scope=summary')).status,401,'revoked Bearer reaches and is denied by route-level ranking auth')
  assert.equal((await post('invalid-token', body)).status, 401)
  console.log('HTTP verified: lost-response recovery, 10 parallel original-key retries, 100 last-serial contenders, identity isolation, revoked-token denial')
})
