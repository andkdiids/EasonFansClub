import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

/**
 * 头像框系统隔离 MySQL 验证。
 *
 * 前置条件（由 QA 脚本准备，见交付说明）：
 *   1. 全新数据库；
 *   2. 用 HEAD 版 schema 生成基线 DDL 并导入；
 *   3. 应用 prisma/migrations/20261203200000_add_avatar_frame_system/migration.sql；
 *   4. 比对「迁移前漂移」与「迁移后漂移」完全一致（迁移恰好补齐 schema 差异）。
 *
 * 本文件负责第 5 步：在真实 schema 上验证结构约束与业务语义。
 * 未提供 AVATAR_FRAME_DATABASE_URL 时自动跳过，保证本地/CI 常规测试不受影响。
 */
const databaseUrl = process.env.AVATAR_FRAME_DATABASE_URL || ''
const skip = !databaseUrl

const TABLES = ['AvatarFrame', 'UserAvatarFrame', 'ActivityAvatarFrameReward']

const EXPECTED_FOREIGN_KEYS: Array<[string, string, string]> = [
  ['UserAvatarFrame_userId_fkey', 'UserAvatarFrame', 'CASCADE'],
  ['UserAvatarFrame_avatarFrameId_fkey', 'UserAvatarFrame', 'RESTRICT'],
  ['UserAvatarFrame_grantedBy_fkey', 'UserAvatarFrame', 'SET NULL'],
  ['ActivityAvatarFrameReward_activityId_fkey', 'ActivityAvatarFrameReward', 'CASCADE'],
  ['ActivityAvatarFrameReward_avatarFrameId_fkey', 'ActivityAvatarFrameReward', 'RESTRICT'],
  ['User_equippedAvatarFrameId_fkey', 'User', 'SET NULL'],
]

test('头像框：真实 schema 约束与发放/佩戴/过期/活动奖励语义', { skip }, async () => {
  // 服务层内部使用共享 prisma 单例，必须在导入前把连接指向隔离库。
  process.env.DATABASE_URL = databaseUrl
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl })
  const suffix = Date.now().toString(36)
  const ownerId = `rx-af-owner-${suffix}`
  const otherId = `rx-af-other-${suffix}`
  try {
    // MySQL on Windows exposes physical names in lowercase; Linux keeps declared case.
    const casing=await prisma.$queryRaw<Array<{lowerCaseTables:bigint|number}>>`SELECT @@lower_case_table_names AS lowerCaseTables`
    const tableName=(name:string)=>Number(casing[0].lowerCaseTables)===0?name:name.toLowerCase()
    // ---------- 结构：迁移产物是否符合设计 ----------
    const tableRows = await prisma.$queryRawUnsafe<Array<{ TABLE_NAME: string }>>(
      `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${TABLES.map(() => '?').join(',')})`,
      ...TABLES,
    )
    assert.deepEqual(tableRows.map((row) => tableName(row.TABLE_NAME)).sort(), TABLES.map(tableName).sort(), '三张新表必须存在')

    const fkRows = await prisma.$queryRawUnsafe<Array<{ CONSTRAINT_NAME: string; TABLE_NAME: string; DELETE_RULE: string }>>(
      `SELECT CONSTRAINT_NAME, TABLE_NAME, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME IN ('UserAvatarFrame', 'ActivityAvatarFrameReward', 'User')`,
    )
    for (const [name, table, deleteRule] of EXPECTED_FOREIGN_KEYS) {
      const row = fkRows.find((item) => item.CONSTRAINT_NAME === name)
      assert.ok(row, `缺少外键 ${name}`)
      assert.equal(tableName(row!.TABLE_NAME), tableName(table), `${name} 所属表不正确`)
      assert.equal(row!.DELETE_RULE, deleteRule, `${name} 的删除策略应为 ${deleteRule}`)
    }

    const indexRows = await prisma.$queryRawUnsafe<Array<{ INDEX_NAME: string; NON_UNIQUE: bigint | number }>>(
      `SELECT INDEX_NAME, NON_UNIQUE FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserAvatarFrame' GROUP BY INDEX_NAME, NON_UNIQUE`,
    )
    const grantKeyIndex = indexRows.find((row) => row.INDEX_NAME === 'UserAvatarFrame_grantKey_key')
    assert.ok(grantKeyIndex, 'grantKey 必须建唯一索引（幂等依赖）')
    assert.equal(Number(grantKeyIndex!.NON_UNIQUE), 0, 'grantKey 索引必须是唯一索引')
    for (const required of [
      'UserAvatarFrame_userId_status_expiresAt_idx',
      'UserAvatarFrame_userId_grantedAt_idx',
      'UserAvatarFrame_avatarFrameId_status_idx',
      'UserAvatarFrame_grantedBy_createdAt_idx',
    ]) {
      assert.ok(indexRows.some((row) => row.INDEX_NAME === required), `缺少索引 ${required}`)
    }

    // ---------- 数据准备 ----------
    await prisma.user.createMany({
      data: [
        { id: ownerId, username: `af_owner_${suffix}`, usernameNormalized: `af_owner_${suffix}`, passwordHash: 'x', nickname: `owner_${suffix}` },
        { id: otherId, username: `af_other_${suffix}`, usernameNormalized: `af_other_${suffix}`, passwordHash: 'x', nickname: `other_${suffix}` },
      ],
    })

    const service = await import('../lib/avatar-frame-service')

    const frame = await prisma.avatarFrame.create({
      data: {
        name: `CHIN UP ${suffix}`,
        imageUrl: 'https://media.ecfc.fans/avatar-frames/test/frame.png',
        storageKey: 'avatar-frames/test/frame.png',
        avatarScale: 0.86,
        avatarOffsetX: -4,
        avatarOffsetY: 6,
        frameScale: 1.12,
        defaultValidityType: 'DAYS',
        defaultValidityDays: 7,
      },
      select: { id: true },
    })

    // ---------- 1) 发放幂等 ----------
    const first = await service.grantAvatarFrameWithDb(prisma, {
      userId: ownerId, avatarFrameId: frame.id, sourceType: 'ADMIN_GRANT', sourceId: 'seed', idempotencyScope: 'admin:test:1',
    })
    const second = await service.grantAvatarFrameWithDb(prisma, {
      userId: ownerId, avatarFrameId: frame.id, sourceType: 'ADMIN_GRANT', sourceId: 'seed', idempotencyScope: 'admin:test:1',
    })
    assert.equal(first.created, true)
    assert.equal(second.created, false, '重复发放必须幂等')
    assert.equal(second.recordId, first.recordId, '重复发放返回同一条记录')
    assert.equal(await prisma.userAvatarFrame.count({ where: { userId: ownerId, avatarFrameId: frame.id } }), 1)
    const days = Math.round((new Date(first.expiresAt as unknown as string).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
    assert.equal(days, 7, '默认有效期 7 天落到记录上')

    // ---------- 2) 并发发放只落一条 ----------
    await Promise.all(Array.from({ length: 6 }, () => service.grantAvatarFrameWithDb(prisma, {
      userId: otherId, avatarFrameId: frame.id, sourceType: 'ADMIN_GRANT', sourceId: 'seed', idempotencyScope: 'admin:test:concurrent',
    })))
    assert.equal(await prisma.userAvatarFrame.count({ where: { userId: otherId, avatarFrameId: frame.id } }), 1, '并发发放只产生一条记录')

    // ---------- 3) 佩戴权限：不能戴别人的记录 ----------
    const otherRecord = await prisma.userAvatarFrame.findFirstOrThrow({ where: { userId: otherId, avatarFrameId: frame.id }, select: { id: true } })
    const stolen = await service.equipAvatarFrame(ownerId, otherRecord.id)
    assert.equal(stolen.ok, false)
    assert.equal(stolen.ok === false && stolen.code, 'NOT_OWNED', '越权佩戴被服务端拒绝')

    const ownRecord = await prisma.userAvatarFrame.findFirstOrThrow({ where: { userId: ownerId, avatarFrameId: frame.id }, select: { id: true } })
    const equipped = await service.equipAvatarFrame(ownerId, ownRecord.id)
    assert.equal(equipped.ok, true)
    assert.equal(
      (await prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { equippedAvatarFrameId: true } })).equippedAvatarFrameId,
      ownRecord.id,
    )

    // ---------- 4) 批量读取：一次查询、不泄露发放记录 ----------
    const uidRows = await prisma.user.findMany({ where: { id: { in: [ownerId, otherId] } }, select: { id: true, uid: true } })
    const ownerUid = uidRows.find((row) => row.id === ownerId)!.uid
    const otherUid = uidRows.find((row) => row.id === otherId)!.uid
    const batch = await service.getEquippedAvatarFramesByUids([ownerUid, otherUid, ownerUid])
    const ownerEntry = batch[String(ownerUid)]
    assert.ok(ownerEntry, '佩戴中的用户出现在批量结果里')
    assert.equal(ownerEntry.avatarScale, 0.86)
    assert.equal(ownerEntry.frameScale, 1.12)
    assert.equal(Object.prototype.hasOwnProperty.call(ownerEntry, 'grantReason'), false, '公开信息不含发放记录字段')
    assert.equal(Object.prototype.hasOwnProperty.call(ownerEntry, 'notifiedAt'), false, '公开信息不含内部字段')

    // Editing template effects must neither re-grant nor replace the equipped record.
    assert.equal(ownerEntry.effects, undefined)
    const effectSpec = { enabled: true, effects: [{ type: 'COIN_RISE', layer: 'BACK', count: 5 }, { type: 'METAL_SWEEP' }] }
    await prisma.avatarFrame.update({ where: { id: frame.id }, data: { effects: effectSpec } })
    const synced = (await service.getEquippedAvatarFramesByUids([ownerUid]))[String(ownerUid)]
    assert.equal(synced.effects?.enabled,true)
    assert.deepEqual(synced.effects?.effects.map(item=>item.type), ['COIN_RISE','METAL_SWEEP'])
    assert.equal(synced.effects?.effects[0].layer, 'BACK')
    assert.equal(synced.effects?.effects[0].count, 5)
    const { effects: displayed, ...originalFields } = synced
    assert.ok(displayed)
    assert.deepEqual(originalFields, ownerEntry)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:ownerId}})).equippedAvatarFrameId, ownRecord.id)
    assert.equal(await prisma.userAvatarFrame.count({where:{userId:ownerId,avatarFrameId:frame.id}}),1)
    await prisma.avatarFrame.update({where:{id:frame.id},data:{effects:{...effectSpec,enabled:false}}})
    assert.equal((await service.getEquippedAvatarFramesByUids([ownerUid]))[String(ownerUid)].effects?.enabled,false)

    // ---------- 5) 过期：不可佩戴、自动清理、记录保留 ----------
    await prisma.userAvatarFrame.update({ where: { id: ownRecord.id }, data: { expiresAt: new Date(Date.now() - 60_000) } })
    const expiredEquip = await service.equipAvatarFrame(ownerId, ownRecord.id)
    assert.equal(expiredEquip.ok, false)
    assert.equal(expiredEquip.ok === false && expiredEquip.code, 'EXPIRED', '过期的头像框不能再佩戴')
    // 另一条记录模拟“到期但还未被标记”，验证清理任务本身。
    await prisma.userAvatarFrame.update({ where: { id: otherRecord.id }, data: { expiresAt: new Date(Date.now() - 60_000) } })
    const swept = await service.sweepExpiredAvatarFrames(new Date())
    assert.ok(swept.expired >= 1, '清理任务标记了到期记录')
    assert.equal(
      (await prisma.userAvatarFrame.findUniqueOrThrow({ where: { id: otherRecord.id }, select: { status: true } })).status,
      'EXPIRED',
      '到期记录被标记为 EXPIRED',
    )
    assert.equal(
      (await prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { equippedAvatarFrameId: true } })).equippedAvatarFrameId,
      null,
      '过期后自动恢复默认头像（含已被提前标记的失效记录）',
    )
    assert.equal(
      (await prisma.userAvatarFrame.findUniqueOrThrow({ where: { id: ownRecord.id }, select: { status: true } })).status,
      'EXPIRED',
      '过期记录保留、状态可查',
    )

    // ---------- 6) 素材删除保护（数据库层面） ----------
    await assert.rejects(
      () => prisma.avatarFrame.delete({ where: { id: frame.id } }),
      /Foreign key constraint|RESTRICT|constraint fails/i,
      '存在发放记录时数据库拒绝删除素材',
    )

    // ---------- 7) 活动奖励：核销才发放 ----------
    const activityId = `rx-af-activity-${suffix}`
    const endedActivityId = `rx-af-ended-${suffix}`
    await prisma.activity.create({
      data: {
        id: activityId, title: `核销活动 ${suffix}`, description: '', status: 'PUBLISHED', verificationMode: 'MANUAL',
      },
    })
    await prisma.activity.create({
      data: {
        id: endedActivityId, title: `无需核销活动 ${suffix}`, description: '', status: 'PUBLISHED', verificationMode: 'NONE',
        endsAt: new Date(Date.now() + 3_600_000),
      },
    })
    await prisma.activityRegistration.create({ data: { id: `rx-af-reg-pending-${suffix}`, activityId, userId: ownerId, status: 'ACTIVE' } })
    await prisma.activityRegistration.create({
      data: {
        id: `rx-af-reg-verified-${suffix}`, activityId, userId: otherId, status: 'ACTIVE',
        verifiedAt: new Date(), checkedInAt: new Date(), checkInSource: 'MANUAL',
      },
    })
    await prisma.activityAvatarFrameReward.create({ data: { activityId, avatarFrameId: frame.id, validityType: 'DAYS', validityDays: 30 } })
    await prisma.activityAvatarFrameReward.create({ data: { activityId: endedActivityId, avatarFrameId: frame.id, validityType: 'PERMANENT' } })

    const { grantEligibleActivityAvatarFrames } = await import('../lib/activity-avatar-frame-rewards')
    const summary = await grantEligibleActivityAvatarFrames({ activityId })
    assert.equal(summary.granted, 1, '只有核销成功的报名获得头像框')
    assert.equal(await prisma.userAvatarFrame.count({ where: { userId: ownerId, sourceType: 'ACTIVITY', sourceId: activityId } }), 0, '仅报名不发放')
    assert.equal(await prisma.userAvatarFrame.count({ where: { userId: otherId, sourceType: 'ACTIVITY', sourceId: activityId } }), 1)

    // 重复核销/任务重试：不重复发放、不重复通知。
    const repeat = await grantEligibleActivityAvatarFrames({ activityId })
    assert.equal(repeat.granted, 0)
    assert.equal(repeat.duplicate, 1)
    assert.equal(await prisma.notification.count({ where: { recipientId: otherId, key: { startsWith: 'avatar-frame:' } } }), 1, '通知按发放记录幂等')

    // 无需核销的活动必须等活动结束后才发放。
    const notEnded = await grantEligibleActivityAvatarFrames({ activityId: endedActivityId })
    assert.equal(notEnded.granted, 0, '活动未结束不发放')
    await prisma.activity.update({ where: { id: endedActivityId }, data: { endsAt: new Date(Date.now() - 60_000) } })
    await prisma.activityRegistration.create({ data: { id: `rx-af-reg-none-${suffix}`, activityId: endedActivityId, userId: ownerId, status: 'ACTIVE' } })
    const ended = await grantEligibleActivityAvatarFrames({ activityId: endedActivityId })
    assert.equal(ended.granted, 1, '活动结束后无需核销即可发放')

    // ---------- 8) 一个活动只能配置一个头像框奖励 ----------
    await assert.rejects(
      () => prisma.activityAvatarFrameReward.create({ data: { activityId, avatarFrameId: frame.id } }),
      /Unique constraint|Duplicate/i,
    )

    // ---------- 9) 收藏馆：同一头像框多次获得合并展示 ----------
    const collection = await service.getAvatarFrameCollection(otherId, new Date())
    const activeItem = collection.items.find((item) => item.frameId === frame.id)
    assert.ok(activeItem, '收藏馆包含已获得的头像框')
    assert.equal(activeItem!.status, 'ACTIVE', '优先展示仍有效的那条记录')
    assert.equal(activeItem!.equipped, false)
    assert.equal(collection.items.filter((item) => item.frameId === frame.id).length, 1, '同一头像框只出现一次')

    const ownerCollection = await service.getAvatarFrameCollection(ownerId, new Date())
    const ownerItem = ownerCollection.items.find((item) => item.frameId === frame.id)
    assert.ok(ownerItem, '过期记录仍在收藏馆可查')
    assert.ok(ownerItem!.recordCount >= 2, '多次获得合并计数')
    assert.equal(
      await prisma.userAvatarFrame.count({ where: { userId: ownerId, avatarFrameId: frame.id, status: 'EXPIRED' } }),
      1,
      '过期记录保留在数据库可查',
    )
  } finally {
    // 清理：按外键依赖顺序，保证隔离库可反复使用。
    try {
      await prisma.user.updateMany({ where: { id: { in: [ownerId, otherId] } }, data: { equippedAvatarFrameId: null } })
      await prisma.userAvatarFrame.deleteMany({ where: { userId: { in: [ownerId, otherId] } } })
      await prisma.activityAvatarFrameReward.deleteMany({ where: { AvatarFrame: { storageKey: 'avatar-frames/test/frame.png' } } })
      await prisma.activityRegistration.deleteMany({ where: { userId: { in: [ownerId, otherId] } } })
      await prisma.activity.deleteMany({ where: { id: { startsWith: 'rx-af-' } } })
      await prisma.avatarFrame.deleteMany({ where: { storageKey: 'avatar-frames/test/frame.png' } })
      await prisma.notification.deleteMany({ where: { recipientId: { in: [ownerId, otherId] } } })
      await prisma.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } })
    } catch (error) {
      console.error('[avatar-frame-mysql] 清理失败', error)
    }
    await prisma.$disconnect()
  }
})
