import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import sharp from 'sharp'

const url = process.env.FRAME_SALARY_ISOLATED_DB_URL
if (url) {
  const parsed = new URL(url)
  assert.equal(parsed.protocol, 'mysql:')
  assert.equal(parsed.hostname, '127.0.0.1')
  assert.equal(parsed.pathname, '/frame_salary_v2_qa')
  assert.equal(parsed.port, '56189')
  process.env.DATABASE_URL = url
}

test('real MySQL: salary eligibility starts with historical published works, records successful publication once, and snapshots week-end', { skip: !url }, async () => {
  const db = new PrismaClient({ datasourceUrl: url! })
  const { initializeFrameSalaryEligibility, lockFrameSalaryEligibilityWriter, recordFrameSalaryEligibility,
    firstCoveredFrameSalaryWeek, readFrameSalaryEligibleCounts, previewFrameSalaryEligibility } = await import('../lib/avatar-frame-creator-salary-eligibility')
  const { reviewFrameSubmission } = await import('../lib/studio/frame-review')
  const { setFrameSalaryInvalidDuplicate } = await import('../lib/avatar-frame-creator-salary-duplicate')
  const tag = 'salary-elig-' + randomUUID()
  const users: string[] = []
  let initialized = false
  async function user(kind: 'USER' | 'SUPER_ADMIN') {
    const username = tag + '-' + kind
    const row = await db.user.create({ data: { username, usernameNormalized: username, nickname: username, passwordHash: 'fixture-only', role: kind } })
    users.push(row.id)
    return row
  }
  try {
    const baseline = await db.frameSalaryEligibilityTracking.findUniqueOrThrow({ where: { id: 1 } })
    assert.equal(baseline.coveredFrom, null, 'run only in a fresh disposable QA schema')
    const creator = await user('USER'), reviewer = await user('SUPER_ADMIN')
    const png = await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 255, g: 127, b: 0, alpha: 0.5 } } }).png().toBuffer()
    const asset = await db.frameMarketAsset.create({ data: { ownerId: creator.id, storageKey: 'qa/' + tag + '.png',
      purpose: 'FINAL', width: 128, height: 128, bytes: png.length, sha256: createHash('sha256').update(png).digest('hex') } })
    const makeProject = (title: string) => db.studioProject.create({ data: { userId: creator.id, toolSlug: 'avatar-frame', title, data: {} } })
    const makeSubmission = (projectId: string, version: number, status: string) => db.frameSubmission.create({ data: {
      projectId, creatorId: creator.id, version, status, finalAssetId: asset.id, name: 'QA work ' + version,
      description: 'isolated', copyrightDeclaration: 'isolated', document: {}, sourceAssetIds: [],
    } })
    const historical = await makeProject('pre-existing, normally unlisted')
    const oldSubmission = await makeSubmission(historical.id, 1, 'APPROVED')
    const frame = await db.avatarFrame.create({ data: { name: tag, imageUrl: 'https://example.invalid/qa.png' } })
    const oldProduct = await db.frameMarketProduct.create({ data: { projectId: historical.id, creatorId: creator.id,
      activeSubmissionId: oldSubmission.id, avatarFrameId: frame.id, listed: false } })
    const pending = await makeProject('publication pending')
    const pendingSubmission = await makeSubmission(pending.id, 1, 'PENDING')
    const preview = await previewFrameSalaryEligibility(db)
    assert.equal(preview.coveredFrom, null)
    assert.equal(preview.eligibleWorks, 1)
    assert.equal(await db.frameSalaryEligibilityEvent.count(), 0)
    await assert.rejects(initializeFrameSalaryEligibility(db, new Date(preview.firstConfigurableWeek.getTime() + 7 * 86_400_000)), /FRAME_SALARY_EXPECTED_WEEK_CHANGED/)
    assert.equal(await db.frameSalaryEligibilityEvent.count(), 0)
    const unexpected = await db.frameSalaryEligibilityEvent.create({ data: { projectId: pending.id, creatorId: creator.id, eligible: false, effectiveAt: preview.capturedAt } })
    try {
      await assert.rejects(previewFrameSalaryEligibility(db), /FRAME_SALARY_UNINITIALIZED_HISTORY/)
      await assert.rejects(initializeFrameSalaryEligibility(db, preview.firstConfigurableWeek), /FRAME_SALARY_UNINITIALIZED_HISTORY/)
      assert.equal((await db.frameSalaryEligibilityTracking.findUniqueOrThrow({ where: { id: 1 } })).coveredFrom, null)
    } finally {
      await db.frameSalaryEligibilityEvent.delete({ where: { id: unexpected.id } })
    }
    const results = await Promise.all([1, 2].map(() => initializeFrameSalaryEligibility(db, preview.firstConfigurableWeek)))
    const coverage = results.find(r => r.initialized)!
    initialized = Boolean(coverage)
    assert.equal(results.filter(r => r.initialized).length, 1)
    assert.equal(coverage.inserted, 1)
    assert.deepEqual(results.map(r => r.coveredFrom), [coverage.coveredFrom, coverage.coveredFrom])
    assert.equal((await initializeFrameSalaryEligibility(db)).initialized, false)
    assert.equal(await db.frameCreatorSalaryPeriod.count(), 0)
    assert.equal(await db.frameCreatorWeeklySalary.count(), 0)
    assert.equal(await db.pointLog.count({ where: { userId: creator.id } }), 0)
    assert.equal(await db.frameSalaryEligibilityEvent.count({ where: { creatorId: creator.id, eligible: true } }), 1)
    assert.equal(await db.frameSalaryEligibilityEvent.count({ where: { projectId: pending.id } }), 0)
    const weekStart = firstCoveredFrameSalaryWeek(coverage.coveredFrom)
    const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000)
    const weekBefore = new Date(weekStart.getTime() - 7 * 86_400_000)
    await assert.rejects(readFrameSalaryEligibleCounts(db, { weekStart: weekBefore, weekEnd: weekStart }), /FRAME_SALARY_WEEK_NOT_COVERED/)
    let fail = true
    const storage = { db, readAsset: async () => png, publishAsset: async () => {
      if (fail) throw new Error('isolated failure')
      return 'https://example.invalid/' + tag + '.png'
    } }
    await assert.rejects(reviewFrameSubmission(reviewer.id, pendingSubmission.id, 'APPROVED', '', storage), /APPROVAL_STORAGE_RETRY_NEEDED/)
    assert.equal(await db.frameSalaryEligibilityEvent.count({ where: { projectId: pending.id } }), 0)
    fail = false
    await Promise.all([1,2].map(() => reviewFrameSubmission(reviewer.id, pendingSubmission.id, 'APPROVED', '', storage)))
    assert.equal(await db.frameSalaryEligibilityEvent.count({ where: { projectId: pending.id, eligible: true } }), 1)
    const replacement = await makeSubmission(pending.id, 2, 'PENDING')
    await assert.rejects(reviewFrameSubmission(reviewer.id, replacement.id, 'APPROVED', '', storage), /APPROVAL_REPLACEMENT_REQUIRED/)
    await assert.rejects(reviewFrameSubmission(reviewer.id, replacement.id, 'APPROVED', '', {
      ...storage, replacement: { expectedActiveSubmissionId: 'stale', preserveEffects: false },
    }), /APPROVAL_WORK_CHANGED/)
    await reviewFrameSubmission(reviewer.id, replacement.id, 'APPROVED', '', {
      ...storage, replacement: { expectedActiveSubmissionId: pendingSubmission.id, preserveEffects: false },
    })
    assert.equal(await db.frameSalaryEligibilityEvent.count({ where: { projectId: pending.id } }), 1)
    const getCount = async (start: Date, end: Date) => (await readFrameSalaryEligibleCounts(db, {
      weekStart: start, weekEnd: end, afterCreatorId: '', limit: 100,
    })).find(x => x.creatorId === creator.id)?.eligibleProjectCount
    assert.equal(await getCount(weekStart, weekEnd), 2)

    const replacementProduct = await db.frameMarketProduct.findUniqueOrThrow({where:{projectId:pending.id}})
    const mark = {object:'fixture',productId:replacementProduct.id,invalidDuplicate:true,reason:'isolated duplicate decision'}
    await assert.rejects(setFrameSalaryInvalidDuplicate(creator.id,mark,db),/REVIEW_PERMISSION_REVOKED/)
    assert.deepEqual(await setFrameSalaryInvalidDuplicate(reviewer.id,mark,db),{invalidDuplicate:true,changed:true})
    assert.deepEqual(await setFrameSalaryInvalidDuplicate(reviewer.id,mark,db),{invalidDuplicate:true,changed:false})
    assert.equal(await getCount(weekStart,weekEnd),1)
    assert.equal((await db.frameMarketProduct.findUniqueOrThrow({where:{id:replacementProduct.id}})).listed,true)
    assert.deepEqual(await setFrameSalaryInvalidDuplicate(reviewer.id,{...mark,invalidDuplicate:false},db),{invalidDuplicate:false,changed:true})
    assert.equal(await getCount(weekStart,weekEnd),2)
    assert.equal(await db.adminActionLog.count({where:{adminId:reviewer.id,action:{startsWith:'FRAME_CREATOR_SALARY_DUPLICATE_'}}}),2)
    // Simulate an exclusion exactly on the exclusive week boundary in this disposable DB.
    await db.$transaction(async tx => {
      const tracking = await lockFrameSalaryEligibilityWriter(tx)
      await tx.frameMarketProduct.update({ where: { id: oldProduct.id }, data: { violationDisabled: true } })
      await recordFrameSalaryEligibility(tx, tracking, { creatorId: creator.id, projectId: historical.id })
      const change = await tx.frameSalaryEligibilityEvent.findFirstOrThrow({ where: { projectId: historical.id }, orderBy: { id: 'desc' } })
      assert.equal(change.eligible, false)
      await tx.frameSalaryEligibilityEvent.update({ where: { id: change.id }, data: { effectiveAt: weekEnd } })
    })
    assert.equal(await getCount(weekStart, weekEnd), 2)
    assert.equal(await getCount(weekEnd, new Date(weekEnd.getTime() + 7 * 86_400_000)), 1)
  } finally {
    if (initialized) {
      // This entire baseline is test-owned; no pre-existing marker may be changed.
      await db.frameSalaryEligibilityEvent.deleteMany()
      await db.frameSalaryEligibilityTracking.update({ where: { id: 1 }, data: { coveredFrom: null } })
    }
    if (users.length) {
      const products = await db.frameMarketProduct.findMany({ where: { creatorId: { in: users } }, select: { id: true, avatarFrameId: true } })
      await db.userAvatarFrame.deleteMany({ where: { userId: { in: users } } })
      await db.frameMarketProduct.deleteMany({ where: { id: { in: products.map(p => p.id) } } })
      await db.avatarFrame.deleteMany({ where: { id: { in: products.map(p => p.avatarFrameId) } } })
      await db.notification.deleteMany({ where: { recipientId: { in: users } } })
      await db.adminActionLog.deleteMany({ where: { adminId: { in: users } } })
      await db.frameSubmission.deleteMany({ where: { creatorId: { in: users } } })
      await db.frameMarketAsset.deleteMany({ where: { ownerId: { in: users } } })
      await db.studioProject.deleteMany({ where: { userId: { in: users } } })
      await db.user.deleteMany({ where: { id: { in: users } } })
    }
    await db.$disconnect()
  }
})
