import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.FRAME_SALARY_ISOLATED_DB_URL
if (url) {
  const parsed = new URL(url)
  assert.equal(parsed.protocol, 'mysql:')
  assert.equal(parsed.hostname, '127.0.0.1')
  assert.equal(parsed.pathname, '/frame_salary_v2_qa')
  assert.ok(parsed.port)
  process.env.DATABASE_URL = url
}
test('real MySQL: creator weekly salary serializes and credits just once under shared cap', { skip: !url }, async () => {
  const db = new PrismaClient({ datasourceUrl: url! })
  const { settleFrameCreatorSalarySnapshot } = await import('../lib/avatar-frame-creator-salary-settlement')
  const name = 'salary-qa-' + randomUUID()
  const weekStart = new Date('2027-01-24T16:00:00Z')
  const weekEnd = new Date('2027-01-31T16:00:00Z')
  const now = new Date('2027-02-09T00:00:00Z')
  const creator = await db.user.create({
    data: { username: name, usernameNormalized: name, nickname: 'QA creator', passwordHash: 'fixture-only', status: 'ACTIVE', points: 0 },
  })
  try {
    const month = await db.frameRevenueMonth.create({ data: {
      creatorId: creator.id, month: '2027-02', capUnits: BigInt(1874000),
      effectiveUnits: BigInt(1870123), theoreticalUnits: BigInt(1870123),
    } })
    await db.frameRevenueAccount.create({ data: { creatorId: creator.id, carryUnits: BigInt(997) } })
    const input = { creatorId: creator.id, weekStart, activationWeekStart: weekStart, eligibleProjectCount: 7 }
    await assert.rejects(settleFrameCreatorSalarySnapshot(input, { db, clock: () => weekEnd }), /SALARY_NOT_DUE/)
    await assert.rejects(settleFrameCreatorSalarySnapshot({ ...input, weekStart: new Date('2027-01-17T16:00:00Z') }, { db, clock: () => now }), /INVALID_SALARY_PERIOD/)
    const concurrent = await Promise.all([
      settleFrameCreatorSalarySnapshot(input, { db, clock: () => now }),
      settleFrameCreatorSalarySnapshot(input, { db, clock: () => now }),
    ])
    assert.deepEqual(concurrent.map(r => r.duplicate).sort(), [false, true])
    assert.equal(concurrent[0].run.id, concurrent[1].run.id)
    assert.equal(concurrent[0].run.monthId, month.id)
    assert.deepEqual([concurrent[0].run.theoreticalPoints, concurrent[0].run.paidPoints, concurrent[0].run.excludedPoints], [127, 3, 124])
    const log = await db.pointLog.findUniqueOrThrow({ where: { businessKey: 'avatar-frame-salary:' + concurrent[0].run.id } })
    assert.equal(log.points, 3)
    assert.equal(log.after - log.before, 3)
    assert.equal(log.id, concurrent[0].run.pointLogId)
    const notices = await db.notification.findMany({where:{recipientId:creator.id}})
    assert.equal(notices.length,1)
    assert.equal(notices[0].key,log.businessKey)
    assert.equal(notices[0].link,'/studio/revenue')
    assert.match(notices[0].content ?? '',/获得3挂号费/)
    const capped = await settleFrameCreatorSalarySnapshot({...input,weekStart:weekEnd},{db,clock:()=>now})
    assert.equal(capped.run.paidPoints,0)
    assert.equal(capped.run.pointLogId,null)
    assert.equal(await db.notification.count({where:{recipientId:creator.id}}),1)
    assert.equal(await db.pointLog.count({ where: { userId: creator.id } }), 1)
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: creator.id } })).points, 3)
    assert.equal((await db.frameRevenueMonth.findUniqueOrThrow({ where: { id: month.id } })).effectiveUnits, BigInt(1873123))
    assert.equal((await db.frameRevenueAccount.findUniqueOrThrow({ where: { creatorId: creator.id } })).carryUnits, BigInt(997))
  } finally {
    await db.notification.deleteMany({where:{recipientId:creator.id}})
    await db.frameCreatorWeeklySalary.deleteMany({ where: { creatorId: creator.id } })
    await db.frameRevenueMonth.deleteMany({ where: { creatorId: creator.id } })
    await db.frameRevenueAccount.deleteMany({ where: { creatorId: creator.id } })
    await db.pointLog.deleteMany({ where: { userId: creator.id } })
    await db.user.delete({ where: { id: creator.id } })
    await db.$disconnect()
  }
})
