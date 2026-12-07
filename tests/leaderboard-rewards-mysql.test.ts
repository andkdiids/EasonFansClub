import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prisma } from '../lib/prisma'
import {
  defaultLeaderboardRewardsConfig,
  type LeaderboardRewardsConfig,
} from '../lib/leaderboard-rewards-config'
import {
  runLeaderboardSettlement,
  type CandidatesProvider,
} from '../lib/leaderboard-rewards-settlement'
import type { BoardCandidates } from '../lib/leaderboard-rewards-sources'

/**
 * Isolated-MySQL acceptance for automatic leaderboard rewards.
 *
 * Runs only when LEADERBOARD_MYSQL_QA=1 and DATABASE_URL points at the dedicated
 * `ecfc_leaderboard_qa` fixture database — never at staging or production. It
 * proves the parts source tests cannot: real wallet ledger + cap in one
 * transaction, idempotency under repeat/parallel runs, and badge rollover with
 * permanent dedup. All ranking inputs are injected deterministically; the money
 * / cap / badge / notification path under test is the exact production code.
 */

const qa = process.env.LEADERBOARD_MYSQL_QA === '1'

function assertIsolatedFixture() {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol, 'mysql:')
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname))
  assert.equal(url.pathname, '/ecfc_leaderboard_qa')
}

function config(overrides: Partial<LeaderboardRewardsConfig> = {}): LeaderboardRewardsConfig {
  const c = structuredClone(defaultLeaderboardRewardsConfig)
  c.enabled = true
  c.enabledAt = '2020-01-01T00:00:00+08:00'
  return { ...c, ...overrides }
}

const NOW = new Date('2026-11-30T06:00:00+08:00') // Monday 06:00 Beijing

function provider(boards: BoardCandidates[]): CandidatesProvider {
  return {
    entertainment: async () => boards,
    dashboard: async () => ({
      comment: { boardKey: 'comment:main', boardLabel: '评论榜', candidates: [] },
      aspirin: { boardKey: 'aspirin:main', boardLabel: '会诊榜', candidates: [] },
    }),
  }
}

function board(key: string, rows: Array<[number, string]>): BoardCandidates {
  return { boardKey: `ent:${key}`, boardLabel: key, candidates: rows.map(([rank, userId]) => ({ rank, userId })) }
}

async function createUser(points = 0) {
  const name = 'lb-' + randomUUID()
  return prisma.user.create({ data: {
    id: name, username: name, usernameNormalized: name, nickname: name,
    email: `${name}@example.invalid`, emailVerifiedAt: new Date(), points, passwordHash: 'fixture',
    Profile: { create: { displayName: name } },
  } })
}

async function createBadge() {
  const id = 'badge-' + randomUUID()
  return prisma.badge.create({ data: {
    id, name: id, slug: id, code: id,
    grantType: 'MANUAL', isAutoGrant: false, isEnabled: true, isActive: true,
  } })
}

async function cleanup() {
  await prisma.leaderboardBadgeGrant.deleteMany({})
  await prisma.leaderboardRewardGrant.deleteMany({})
  await prisma.leaderboardWeeklyCapUsage.deleteMany({})
  await prisma.leaderboardSettlementRun.deleteMany({})
  await prisma.pointLog.deleteMany({ where: { businessKey: { startsWith: 'leaderboard:' } } })
  await prisma.notification.deleteMany({ where: { key: { startsWith: 'notify:leaderboard:' } } })
}

async function pointsOf(id: string) {
  return (await prisma.user.findUniqueOrThrow({ where: { id }, select: { points: true } })).points
}

async function withQa(fn: () => Promise<void>) {
  if (!qa) return
  assertIsolatedFixture()
  await cleanup()
  await fn()
}

const qaTest = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !qa, timeout: 180_000 }, async () => withQa(fn))

qaTest('周榜发钱档位准确且按独立 businessKey 幂等', async () => {
  const users = await Promise.all([createUser(), createUser(), createUser(), createUser(), createUser()])
  const ids = users.map((u) => u.id)
  const boards = [board('A', ids.map((id, i) => [i + 1, id] as [number, string]))]
  const cfg = config()
  const first = await runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider(boards) })
  assert.equal(first.status, 'COMPLETED')
  assert.equal(first.summary?.walletPoints, 74 + 74 + 74 + 27 + 27) // ranks 1-3,4,5
  assert.equal(await pointsOf(ids[0]), 74)
  assert.equal(await pointsOf(ids[3]), 27)
  assert.equal(await pointsOf(ids[4]), 27)
  // Re-running the same period is a no-op.
  const again = await runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider(boards) })
  assert.equal(again.status, 'ALREADY')
  assert.equal(await pointsOf(ids[0]), 74, '重复结算不得重复发钱')
  assert.equal(await prisma.pointLog.count({ where: { businessKey: { startsWith: 'leaderboard:' } } }), 5)
})

qaTest('三类 270 上限独立：娱乐/评论/会诊各算各的', async () => {
  // 5 entertainment users, each rank yields 74 (ranks 1-3) or 27 (4-5).
  const entUsers = await Promise.all(Array.from({ length: 5 }, () => createUser()))
  const entBoards = [board('A', entUsers.map((u, i) => [i + 1, u.id] as [number, string]))]
  const commentUsers = await Promise.all(Array.from({ length: 5 }, () => createUser()))
  const aspirinUsers = await Promise.all(Array.from({ length: 5 }, () => createUser()))
  const injected: CandidatesProvider = {
    entertainment: async () => entBoards,
    dashboard: async () => ({
      comment: { boardKey: 'comment:main', boardLabel: '评论榜',
        candidates: commentUsers.map((u, i) => ({ rank: i + 1, userId: u.id })) },
      aspirin: { boardKey: 'aspirin:main', boardLabel: '会诊榜',
        candidates: aspirinUsers.map((u, i) => ({ rank: i + 1, userId: u.id })) },
    }),
  }
  const result = await runLeaderboardSettlement({ kind: 'weekly', config: config(), now: NOW, candidatesProvider: injected })
  assert.equal(result.status, 'COMPLETED')
  // Each category pays its own 74*3 + 27*2 = 276 before cap; but cap applies PER USER,
  // and each user appears once => no clipping. Verify three categories all paid.
  const grants = await prisma.leaderboardRewardGrant.findMany()
  assert.equal(grants.filter((g) => g.category === 'entertainment').length, 5)
  assert.equal(grants.filter((g) => g.category === 'comment').length, 5)
  assert.equal(grants.filter((g) => g.category === 'aspirin').length, 5)
  assert.equal(await pointsOf(commentUsers[0].id), 74)
  assert.equal(await pointsOf(aspirinUsers[0].id), 74)
  // Cap usage rows are per (user, category): three separate categories for the
  // same user id are impossible here, but we assert the category key is stored.
  const caps = await prisma.leaderboardWeeklyCapUsage.findMany()
  assert.ok(caps.some((c) => c.category === 'entertainment'))
  assert.ok(caps.some((c) => c.category === 'comment'))
  assert.ok(caps.some((c) => c.category === 'aspirin'))
})

qaTest('同一用户跨多个娱乐榜单累计触及 270 上限并裁剪', async () => {
  const u = await createUser()
  // One user is rank 1 in six boards -> 6 * 74 = 444, capped at 270.
  const boards = Array.from({ length: 6 }, (_, i) => board(`B${i}`, [[1, u.id]]))
  const result = await runLeaderboardSettlement({ kind: 'weekly', config: config(), now: NOW, candidatesProvider: provider(boards) })
  assert.equal(result.status, 'COMPLETED')
  assert.equal(await pointsOf(u.id), 270)
  const grants = await prisma.leaderboardRewardGrant.findMany({ where: { userId: u.id } })
  const totalOriginal = grants.reduce((s, g) => s + g.originalAmount, 0)
  const totalActual = grants.reduce((s, g) => s + g.actualAmount, 0)
  const totalClipped = grants.reduce((s, g) => s + g.clippedAmount, 0)
  assert.equal(totalOriginal, 444)
  assert.equal(totalActual, 270)
  assert.equal(totalClipped, 174)
  const cap = await prisma.leaderboardWeeklyCapUsage.findFirst({ where: { userId: u.id, category: 'entertainment' } })
  assert.equal(cap?.used, 270)
})

qaTest('月榜额外奖励独立发放，不占用周 270 额度', async () => {
  const u = await createUser()
  const boards = [board('A', [[1, u.id]])]
  // First exhaust the weekly cap for this user.
  await runLeaderboardSettlement({ kind: 'weekly', config: config(), now: NOW, candidatesProvider: provider(Array.from({ length: 6 }, (_, i) => board(`W${i}`, [[1, u.id]]))) })
  const beforeMonthly = await pointsOf(u.id)
  assert.equal(beforeMonthly, 270)
  const result = await runLeaderboardSettlement({ kind: 'monthly', config: config(), now: new Date('2026-12-01T06:00:00+08:00'), candidatesProvider: provider(boards) })
  assert.equal(result.status, 'COMPLETED')
  assert.equal(await pointsOf(u.id), beforeMonthly + 127, '月榜 127 全额到账，不受周额度影响')
  const cap = await prisma.leaderboardWeeklyCapUsage.findFirst({ where: { userId: u.id, category: 'entertainment' } })
  assert.equal(cap?.used, 270, '月榜不得增加周额度使用量')
})

qaTest('谢谢侬只发前三：已有者跳过，不顺延；真实数据库中的钱包与重复结算保持原状', async () => {
  const badge = await createBadge()
  const users = await Promise.all(Array.from({ length: 11 }, () => createUser()))
  const ids = users.map((u) => u.id)
  // u1 and u3 already own the badge.
  const { grantBadge } = await import('../lib/badge-service')
  await grantBadge({ userId: ids[0], badgeId: badge.id, grantKey: `seed:${ids[0]}` })
  await grantBadge({ userId: ids[2], badgeId: badge.id, grantKey: `seed:${ids[2]}` })
  const cfg = config()
  cfg.comment.thankYouEnabled = true
  cfg.comment.thankYouBadgeId = badge.id
  cfg.comment.weeklyTop3 = 74
  cfg.comment.weeklyTop4To10 = 74
  const injected: CandidatesProvider = {
    entertainment: async () => [],
    dashboard: async () => ({
      comment: { boardKey: 'comment:main', boardLabel: '评论榜', candidates: ids.map((id, i) => ({ rank: i + 1, userId: id })) },
      aspirin: { boardKey: 'aspirin:main', boardLabel: '会诊榜', candidates: [] },
    }),
  }
  const result = await runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: injected })
  assert.equal(result.status, 'COMPLETED')
  const badgeGrants = await prisma.leaderboardBadgeGrant.findMany({ where: { badgeKey: 'thankYou' } })
  assert.deepEqual(badgeGrants.map((g) => g.userId), [ids[1]])
  assert.deepEqual(badgeGrants.map((g) => g.rank), [2])
  const payouts = await prisma.leaderboardRewardGrant.findMany({ where: { category: 'comment' }, orderBy: { rank: 'asc' } })
  assert.deepEqual(payouts.map(p => [p.rank, p.actualAmount]), Array.from({length: 10}, (_, i) => [i + 1, 74]))
  for (const id of [ids[0], ids[2]]) assert.equal(await prisma.userBadge.count({ where: { userId: id, badgeId: badge.id, status: 'ACTIVE' } }), 1)
  // The worker can lose its acknowledgement after committing the grants. Simulate a retry of that same durable run, then race a second worker.
  await prisma.leaderboardSettlementRun.updateMany({ where: { kind: 'weekly', status: 'COMPLETED' }, data: { status: 'FAILED', finishedAt: null } })
  await Promise.all([1, 2].map(() => runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: injected })))
  assert.equal(await prisma.leaderboardBadgeGrant.count({ where: { badgeKey: 'thankYou' } }), 1)
  assert.equal(await prisma.leaderboardRewardGrant.count({ where: { category: 'comment' } }), 10)
  assert.equal(await prisma.userBadge.count({ where: { badgeId: badge.id, userId: { in: ids.slice(3) } } }), 0)
})

qaTest('K歌之王跨榜单去重：同一用户只获一枚', async () => {
  const badge = await createBadge()
  const u1 = await createUser()
  const u2 = await createUser()
  const u3 = await createUser()
  const u4 = await createUser()
  const cfg = config()
  cfg.entertainment.kSongKingEnabled = true
  cfg.entertainment.kSongKingBadgeId = badge.id
  const boards = [
    board('A', [[1, u1.id], [2, u2.id], [3, u3.id]]),
    board('B', [[1, u1.id], [2, u2.id], [3, u4.id]]),
  ]
  const result = await runLeaderboardSettlement({ kind: 'monthly', config: cfg, now: new Date('2026-12-01T06:00:00+08:00'), candidatesProvider: provider(boards) })
  assert.equal(result.status, 'COMPLETED')
  const grants = await prisma.leaderboardBadgeGrant.findMany({ where: { badgeKey: 'kSongKing' } })
  const ids = grants.map((g) => g.userId)
  assert.equal(ids.length, new Set(ids).size, 'no user granted twice')
  assert.equal(ids.filter((id) => id === u1.id).length, 1)
  assert.equal(ids.filter((id) => id === u2.id).length, 1)
  assert.deepEqual(ids.sort(), [u1.id, u2.id, u3.id, u4.id].sort())
})

qaTest('通知幂等：重复结算不产生重复通知', async () => {
  const u = await createUser()
  const boards = [board('A', [[1, u.id]])]
  await runLeaderboardSettlement({ kind: 'weekly', config: config(), now: NOW, candidatesProvider: provider(boards) })
  await runLeaderboardSettlement({ kind: 'weekly', config: config(), now: NOW, candidatesProvider: provider(boards) })
  const notices = await prisma.notification.count({ where: { recipientId: u.id, key: { startsWith: 'notify:leaderboard:' } } })
  assert.equal(notices, 1)
})

qaTest('并发结算安全：并行两次运行不重复发钱', async () => {
  const u = await createUser()
  const boards = [board('A', [[1, u.id]])]
  const cfg = config()
  await Promise.all([
    runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider(boards) }),
    runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider(boards) }),
  ])
  assert.equal(await pointsOf(u.id), 74)
  assert.equal(await prisma.pointLog.count({ where: { userId: u.id, businessKey: { startsWith: 'leaderboard:' } } }), 1)
})

qaTest('历史保护：周期早于生效时间自动跳过', async () => {
  const cfg = config()
  cfg.enabledAt = new Date(NOW.getTime() + 86_400_000).toISOString() // go-live after the period
  const result = await runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider([]) })
  assert.equal(result.status, 'SKIPPED')
  assert.equal(result.reason, 'PERIOD_BEFORE_GO_LIVE')
  assert.equal(await prisma.leaderboardSettlementRun.count(), 0)
})

qaTest('显式边界：首个周期可真实结算，更早周期仍被拦截', async () => {
  // NOW is Monday 2026-11-30 06:00 → its cycle is week:2026-11-23.
  const u = await createUser()
  const boards = [board('A', [[1, u.id]])]
  const cfg = config()
  // Go-live AFTER the cycle start: without a boundary this period would be blocked.
  cfg.enabledAt = new Date('2026-11-26T11:11:35.871Z').toISOString()
  cfg.firstWeeklyPeriod = 'week:2026-11-23'

  // Earlier cycle (week:2026-11-16) must stay blocked.
  const earlier = await runLeaderboardSettlement({
    kind: 'weekly', config: { ...cfg, firstWeeklyPeriod: null }, now: NOW,
    candidatesProvider: provider(boards),
  })
  assert.equal(earlier.status, 'SKIPPED', '无边界时更早/跨期周期必须被拦截')

  // With the boundary, the first cycle settles for real.
  const first = await runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider(boards) })
  assert.equal(first.status, 'COMPLETED')
  assert.equal(first.summary?.walletPoints, 74)
  assert.equal(await pointsOf(u.id), 74)

  // Re-run is idempotent: no double pay.
  const again = await runLeaderboardSettlement({ kind: 'weekly', config: cfg, now: NOW, candidatesProvider: provider(boards) })
  assert.equal(again.status, 'ALREADY')
  assert.equal(await pointsOf(u.id), 74, '重复执行不得重复发钱')
  assert.equal(await prisma.pointLog.count({ where: { userId: u.id, businessKey: { startsWith: 'leaderboard:' } } }), 1)
})


qaTest('谢谢侬历史脚本：只读计划、拒绝不符校验、撤销精确来源且保住独立合法持有和钱包', async () => {
  const { mkdtemp, readFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { execFile, spawnSync } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { grantBadgeWithTransaction, revokeBadgeAcquisitionSource } = await import('../lib/badge-service')
  const grantBadge = (input: Parameters<typeof grantBadgeWithTransaction>[1]) => prisma.$transaction(tx=>grantBadgeWithTransaction(tx,input),{timeout:30_000,isolationLevel:'ReadCommitted'})
  const badge = await prisma.badge.findFirst({where:{name:'谢谢侬'}})
    ?? await prisma.badge.update({where:{id:(await createBadge()).id},data:{name:'谢谢侬'}})
  const users = await Promise.all(Array.from({ length:5 },()=>createUser()))
  const cfg=config()
  cfg.comment.thankYouBadgeId=badge.id
  cfg.comment.thankYouEnabled=true
  const injected:CandidatesProvider={entertainment:async()=>[],dashboard:async()=>({
    comment:{boardKey:'comment:main',boardLabel:'评论榜',candidates:users.map((u,i)=>({rank:i+1,userId:u.id}))},
    aspirin:{boardKey:'aspirin:main',boardLabel:'会诊榜',candidates:[]}
  })}
  const settled=await runLeaderboardSettlement({kind:'weekly',config:cfg,now:NOW,candidatesProvider:injected})
  assert.equal(settled.status,'COMPLETED')
  const run=await prisma.leaderboardSettlementRun.findFirstOrThrow({where:{kind:'weekly',status:'COMPLETED'}})
  const sourceId=run.periodKey+':comment:main'
  await grantBadge({userId:users[3].id,badgeId:badge.id,sourceType:'ADMIN_GRANT',sourceId:'isolated-legitimate',grantKey:'isolated-legitimate:'+users[3].id})
  for (const index of [3,4]) {
    const user=users[index]
    const key='leaderboard-badge:thankYou:'+sourceId+':'+user.id
    await grantBadge({userId:user.id,badgeId:badge.id,sourceType:'LEADERBOARD_REWARD',sourceId,grantKey:key})
    await prisma.leaderboardBadgeGrant.create({data:{grantKey:key,runId:run.id,badgeKey:'thankYou',badgeId:badge.id,boardKey:'comment:main',rank:index+1,userId:user.id}})
  }
  const dir=await mkdtemp(join(tmpdir(),'thankyou-isolated-'))
  const backup=join(dir,'backup.json')
  const script='scripts/repair-thank-you-weekly-badge.ts'
  const invoke=(...args:string[])=>spawnSync(process.execPath,['--import','tsx',script,'--period='+run.periodKey,...args],{encoding:'utf8',timeout:90000})
  const points=await Promise.all(users.map(user=>pointsOf(user.id)))
  const ledger=await prisma.pointLog.count()
  const notifications=await prisma.notification.count()
  const initialSources=await prisma.userBadgeSource.findMany({where:{badgeId:badge.id,userId:{in:users.map(u=>u.id)}},orderBy:{id:'asc'}})
  const simulation=invoke()
  assert.equal(simulation.status,0,simulation.stderr)
  assert.deepEqual(await prisma.userBadgeSource.findMany({where:{badgeId:badge.id,userId:{in:users.map(u=>u.id)}},orderBy:{id:'asc'}}),initialSources)
  const plan=JSON.parse(simulation.stdout) as {sha256:string;candidates:{rank:number;otherActiveSources:number}[]}
  assert.deepEqual(plan.candidates,[{...plan.candidates[0],rank:4,otherActiveSources:1},{...plan.candidates[1],rank:5,otherActiveSources:0}])
  const wrongHash=invoke('--apply','--output='+backup,'--approve-sha256='+'0'.repeat(64))
  assert.notEqual(wrongHash.status,0)
  assert.equal(await prisma.userBadgeSource.count({where:{badgeId:badge.id,userId:{in:[users[3].id,users[4].id]},sourceId,isActive:true}}),2)
  // Force a stale second source after a real first update inside one isolated transaction.
  const rollbackRows = [users[3], users[4]].map(user => initialSources.find(src => src.userId === user.id && src.sourceId === sourceId)!)
  await assert.rejects(prisma.$transaction(async tx => {
    for (const [index, source] of rollbackRows.entries()) {
      const result = await revokeBadgeAcquisitionSource({ userId: source.userId, badgeId: badge.id, sourceType: 'LEADERBOARD_REWARD', sourceId, transaction: tx, deferOwnershipRecheck: true,
        expectedSource: { id: source.id, updatedAt: index === 0 ? source.updatedAt : new Date(0) } })
      assert.equal(result.revoked, true)
    }
  }, { timeout: 30_000, isolationLevel: 'ReadCommitted' }), /Approved badge source changed/)
  assert.deepEqual(await prisma.userBadgeSource.findMany({ where: { badgeId: badge.id, userId: { in: users.map(u => u.id) } }, orderBy: { id: 'asc' } }), initialSources, 'the first real update must roll back too')
  const execFixture = promisify(execFile)
  const invokeAsync = (dest:string) => execFixture(process.execPath,['--import','tsx',script,'--period='+run.periodKey,'--apply','--output='+dest,'--approve-sha256='+plan.sha256],{encoding:'utf8',timeout:90000})
  const backups = [backup, join(dir,'backup-concurrent.json')]
  const race = await Promise.allSettled(backups.map(invokeAsync))
  const winner = race.findIndex(x=>x.status==='fulfilled')
  assert.notEqual(winner,-1,JSON.stringify(race))
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1,'same historical batch may commit only once')
  assert.ok((await readFile(backups[winner],'utf8')).includes(plan.sha256))
  assert.equal(await prisma.userBadgeSource.count({where:{badgeId:badge.id,userId:{in:[users[3].id,users[4].id]},sourceId,isActive:true}}),0)
  assert.equal(await prisma.userBadge.count({where:{badgeId:badge.id,userId:users[3].id,status:'ACTIVE'}}),1)
  assert.equal(await prisma.userBadge.count({where:{badgeId:badge.id,userId:users[4].id,status:'ACTIVE'}}),0)
  assert.equal(await prisma.leaderboardBadgeGrant.count({where:{runId:run.id,badgeKey:'thankYou'}}),5,'保留全部必要历史记录')
  const repeat=invoke()
  assert.equal(repeat.status,0,repeat.stderr)
  assert.deepEqual(JSON.parse(repeat.stdout).candidates,[])
  assert.deepEqual(await Promise.all(users.map(user=>pointsOf(user.id))),points)
  assert.equal(await prisma.pointLog.count(),ledger)
  assert.equal(await prisma.notification.count(),notifications)
})
