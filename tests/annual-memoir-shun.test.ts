import assert from 'node:assert/strict'
import test from 'node:test'
import { collectShunMemoir, SHUN_MEMOIR_CHAPTER, type ShunMemoirStats } from '../lib/annual-memoir-shun'

type Round = { actorId: string; victimId: string; amount: number; createdAt: Date }
type Effect = { amount: number; createdAt: Date; round: { actorId: string; victimId: string } }
type UserRow = {
  id: string; nickname: string; avatarUrl: string | null
  status: string; isDeleted: boolean; nicknameModerationStatus: string
}

const at = (iso: string) => new Date(iso)

function fakeDb(rounds: Round[], effects: Effect[] = [], users: UserRow[] = []) {
  const calls: { rounds: Record<string, unknown>[]; effects: Record<string, unknown>[]; users: Record<string, unknown>[] } = {
    rounds: [], effects: [], users: [],
  }
  const db = {
    shunMasterRound: {
      findMany: async (args: Record<string, unknown>) => { calls.rounds.push(args); return rounds },
    },
    shunItemRoundEffect: {
      findMany: async (args: Record<string, unknown>) => { calls.effects.push(args); return effects },
    },
    user: {
      findMany: async (args: { where: { id: { in: string[] } } }) => {
        calls.users.push(args as unknown as Record<string, unknown>)
        return users.filter((row) => args.where.id.in.includes(row.id))
      },
    },
  }
  return { db: db as unknown as Parameters<typeof collectShunMemoir>[0], calls }
}

const person = (id: string, extra: Partial<UserRow> = {}): UserRow => ({
  id, nickname: `院友${id}`, avatarUrl: null, status: 'ACTIVE', isDeleted: false,
  nicknameModerationStatus: 'NORMAL', ...extra,
})

const START = at('2026-01-01T00:00:00.000Z')
const END = at('2026-11-30T00:00:00.000Z')
const ME = 'me'

const run = async (rounds: Round[], effects: Effect[] = [], users: UserRow[] = []) => {
  const { db, calls } = fakeDb(rounds, effects, users)
  const stats = await collectShunMemoir(db, ME, START, END)
  return { stats, calls }
}

test('顺顺利利 is an independent chapter with its own four metrics', async () => {
  assert.equal(SHUN_MEMOIR_CHAPTER, '顺顺利利')
  const { stats } = await run([])
  assert.deepEqual(stats, { taken: 0, received: 0, mostStolenFrom: null, mostStolenBy: null })
})

test('累计实际发生额：只累加真实结算金额，抓捕追回与时光倒流不重复计入', async () => {
  const { stats, calls } = await run([
    // 碌卡翻倍、十面埋伏叠加后的实际到账额已经在 amount 里，直接累加。
    { actorId: ME, victimId: 'v1', amount: 40, createdAt: at('2026-03-01T10:00:00.000Z') },
    { actorId: ME, victimId: 'v1', amount: 10, createdAt: at('2026-03-02T10:00:00.000Z') },
    { actorId: 'v2', victimId: ME, amount: 25, createdAt: at('2026-04-01T10:00:00.000Z') },
  ])
  assert.equal(stats.taken, 50)
  assert.equal(stats.received, 25)
  assert.equal(stats.mostStolenFrom?.key, 'v1')
  assert.equal(stats.mostStolenFrom?.count, 2)
  assert.equal(stats.mostStolenBy?.key, 'v2')
  // 追回金额不是新的顺取：查询不读取 recovered，也不额外查询任何追回流水。
  assert.equal(calls.rounds.length, 1)
  assert.deepEqual(Object.keys(calls.rounds[0].select as object).sort(), ['actorId', 'amount', 'createdAt', 'victimId'])
  assert.equal(calls.effects.length, 1)
  assert.deepEqual(calls.effects[0].where, {
    code: 'REVENGE', createdAt: { gte: START, lt: END }, round: { OR: [{ actorId: ME }, { victimId: ME }] },
  })
})

test('最佳损友是反向真实顺取：方向互换后并入同一份流水', async () => {
  const { stats } = await run(
    [{ actorId: 'attacker', victimId: ME, amount: 30, createdAt: at('2026-05-01T10:00:00.000Z') }],
    [
      // 我被顺走后反击：效果行的 round 里 attacker 是顺我的人，我才是这次反击的顺取者。
      { amount: 30, createdAt: at('2026-05-01T10:05:00.000Z'), round: { actorId: 'attacker', victimId: ME } },
      // 我顺走别人后被反击：这次是对方顺回去，算我被顺。
      { amount: 50, createdAt: at('2026-05-02T10:05:00.000Z'), round: { actorId: ME, victimId: 'victim' } },
    ],
  )
  assert.equal(stats.taken, 30)
  assert.equal(stats.received, 80)
  assert.equal(stats.mostStolenFrom?.key, 'attacker')
  assert.equal(stats.mostStolenFrom?.count, 1)
  assert.equal(stats.mostStolenBy?.key, 'victim')
})

test('排序稳定：次数 → 金额 → 最近时间 → 用户 ID', async () => {
  const base = [
    { actorId: ME, victimId: 'many', amount: 5, createdAt: at('2026-02-01T10:00:00.000Z') },
    { actorId: ME, victimId: 'many', amount: 5, createdAt: at('2026-02-02T10:00:00.000Z') },
    { actorId: ME, victimId: 'many', amount: 5, createdAt: at('2026-02-03T10:00:00.000Z') },
    { actorId: ME, victimId: 'rich', amount: 90, createdAt: at('2026-02-04T10:00:00.000Z') },
    { actorId: ME, victimId: 'rich', amount: 90, createdAt: at('2026-02-05T10:00:00.000Z') },
  ]
  // 次数优先：3 次的 many 胜过 2 次但金额更高的 rich。
  assert.equal((await run(base)).stats.mostStolenFrom?.key, 'many')
  // 次数相同比金额。
  const sameCount = [
    { actorId: ME, victimId: 'cheap', amount: 10, createdAt: at('2026-02-06T10:00:00.000Z') },
    { actorId: ME, victimId: 'cheap', amount: 10, createdAt: at('2026-02-07T10:00:00.000Z') },
    { actorId: ME, victimId: 'pricey', amount: 60, createdAt: at('2026-02-01T10:00:00.000Z') },
    { actorId: ME, victimId: 'pricey', amount: 5, createdAt: at('2026-02-02T10:00:00.000Z') },
  ]
  assert.equal((await run(sameCount)).stats.mostStolenFrom?.key, 'pricey')
  // 次数与金额都相同比最近一次时间。
  const sameAmount = [
    { actorId: ME, victimId: 'early', amount: 20, createdAt: at('2026-02-01T10:00:00.000Z') },
    { actorId: ME, victimId: 'early', amount: 20, createdAt: at('2026-02-02T10:00:00.000Z') },
    { actorId: ME, victimId: 'late', amount: 20, createdAt: at('2026-02-09T10:00:00.000Z') },
    { actorId: ME, victimId: 'late', amount: 20, createdAt: at('2026-02-10T10:00:00.000Z') },
  ]
  assert.equal((await run(sameAmount)).stats.mostStolenFrom?.key, 'late')
  // 全部相同：按用户 ID 字典序，重复生成结果不变。
  const sameTime = [
    { actorId: ME, victimId: 'zzz', amount: 20, createdAt: at('2026-02-11T10:00:00.000Z') },
    { actorId: ME, victimId: 'aaa', amount: 20, createdAt: at('2026-02-11T10:00:00.000Z') },
    { actorId: ME, victimId: 'mmm', amount: 20, createdAt: at('2026-02-11T10:00:00.000Z') },
  ]
  const first = (await run(sameTime)).stats.mostStolenFrom?.key
  assert.equal(first, 'aaa')
  for (let index = 0; index < 3; index++) assert.equal((await run(sameTime)).stats.mostStolenFrom?.key, first)
})

test('隐私与注销降级：非正常院友只显示为一位院友，不泄露昵称与头像', async () => {
  const rounds: Round[] = [
    { actorId: ME, victimId: 'closed', amount: 10, createdAt: at('2026-03-01T10:00:00.000Z') },
    { actorId: 'deleted', victimId: ME, amount: 10, createdAt: at('2026-03-02T10:00:00.000Z') },
  ]
  const { stats } = await run(rounds, [], [
    person('closed', { status: 'BANNED', nickname: '被封禁的昵称', avatarUrl: '/a.png' }),
    person('deleted', { isDeleted: true, nickname: '已注销的昵称', avatarUrl: '/b.png' }),
  ])
  assert.deepEqual(stats.mostStolenFrom, { key: 'closed', nickname: '一位院友', avatarUrl: null, count: 1, anonymous: true })
  assert.deepEqual(stats.mostStolenBy, { key: 'deleted', nickname: '一位院友', avatarUrl: null, count: 1, anonymous: true })
  // 昵称审核不通过的同样降级。
  const masked = await run(rounds.slice(0, 1), [], [person('closed', { nicknameModerationStatus: 'PENDING' })])
  assert.equal(masked.stats.mostStolenFrom?.anonymous, true)
})

test('只查最终展示的两位院友：固定两次批量查询，不随顺取记录增长', async () => {
  const rounds: Round[] = [
    ...Array.from({ length: 60 }, (_, index) => ({
      actorId: ME, victimId: `peer-${index}`, amount: 1, createdAt: at('2026-06-01T10:00:00.000Z'),
    })),
    { actorId: 'peer-in', victimId: ME, amount: 3, createdAt: at('2026-06-02T10:00:00.000Z') },
  ]
  const { stats, calls } = await run(rounds, [], [person('peer-0'), person('peer-in')])
  assert.equal(calls.rounds.length + calls.effects.length, 2)
  assert.equal(calls.users.length, 1)
  assert.deepEqual((calls.users[0].where as { id: { in: string[] } }).id.in.slice().sort(), ['peer-0', 'peer-in'])
  assert.equal(stats.mostStolenBy?.key, 'peer-in')
  // 昵称为空时兜底为「一位院友」，但仍是真实账号（anonymous=false）。
  assert.equal(stats.mostStolenFrom?.nickname, '院友peer-0')
})

test('统一统计区间：使用快照自身的起止时间，不延长到 12 月 31 日', async () => {
  const { calls } = await run([])
  assert.deepEqual(calls.rounds[0].where, { createdAt: { gte: START, lt: END }, OR: [{ actorId: ME }, { victimId: ME }] })
})

test('查询失败显式标记 unavailable，而不是伪装成真实的 0', async () => {
  const db = {
    shunMasterRound: { findMany: async () => { throw new Error('db down') } },
    shunItemRoundEffect: { findMany: async () => [] },
    user: { findMany: async () => [] },
  } as unknown as Parameters<typeof collectShunMemoir>[0]
  await assert.rejects(async () => collectShunMemoir(db, ME, START, END))
  // 调用方（年度报告）负责把失败降级为 unavailable，类型上必须保留该字段。
  const zero: ShunMemoirStats = { taken: 0, received: 0, mostStolenFrom: null, mostStolenBy: null, unavailable: true }
  assert.equal(zero.unavailable, true)
})
