import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  fitAvatarFrameForAvatar,
  formatAvatarFrameRemaining,
  normalizeAvatarFramePlacement,
  resolveAvatarFrameExpiry,
  resolveAvatarFrameForAvatar,
  resolveAvatarFramePreview,
  resolveUserAvatarFrameStatus,
} from '../lib/avatar-frame'

const read = (path: string) => readFileSync(path, 'utf8')

test('头像框数据模型：定义、获得记录、活动奖励三表，删除策略保护历史记录', () => {
  const schema = read('prisma/schema.prisma')
  const migration = read('prisma/migrations/20261203200000_add_avatar_frame_system/migration.sql')

  for (const model of ['AvatarFrame', 'UserAvatarFrame', 'ActivityAvatarFrameReward']) {
    assert.match(schema, new RegExp(`model ${model} \\{`), `模型存在：${model}`)
    assert.match(migration, new RegExp(`CREATE TABLE \`${model}\``), `迁移建表：${model}`)
  }
  for (const field of ['avatarScale', 'avatarOffsetX', 'avatarOffsetY', 'frameScale', 'defaultValidityType', 'defaultValidityDays', 'defaultExpiresAt']) {
    assert.match(schema, new RegExp(`${field}\\s+\\S+`), `定义字段存在：${field}`)
  }
  // 获得记录独立保存有效期与来源，并保留历史（不随过期删除）。
  for (const field of ['sourceType', 'sourceId', 'grantedAt', 'expiresAt', 'grantReason', 'grantKey']) {
    assert.match(schema, new RegExp(`\\b${field}\\s+\\S+`), `记录字段存在：${field}`)
  }
  // 幂等键唯一 + 历史保护：素材被引用时不可删除。
  assert.match(schema, /grantKey\s+String\?\s+@unique/)
  assert.match(migration, /UNIQUE INDEX `UserAvatarFrame_grantKey_key`/)
  assert.match(schema, /AvatarFrame\s+AvatarFrame\s+@relation\(fields: \[avatarFrameId\], references: \[id\], onDelete: Restrict\)/)
  assert.match(migration, /ON DELETE RESTRICT ON UPDATE CASCADE/)
  // 用户删除时清理个人记录，但不动头像字段。
  assert.match(migration, /`UserAvatarFrame_userId_fkey` FOREIGN KEY \(`userId`\) REFERENCES `User` \(`id`\) ON DELETE CASCADE/)
  assert.match(migration, /ADD COLUMN `equippedAvatarFrameId` VARCHAR\(191\) NULL/)
  // 迁移必须是纯新增：不改写头像与历史资料。
  assert.doesNotMatch(migration, /\b(?:DROP|TRUNCATE|RENAME)\b/i)
  assert.doesNotMatch(migration, /UPDATE `User` SET|MODIFY `avatarUrl`/i)
})

test('头像与头像框的几何换算：缩放、偏移与预览口径完全一致', () => {
  const identity = resolveAvatarFrameForAvatar(80, { avatarScale: 1, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 1 })
  assert.equal(identity.frameSize, 80)
  assert.equal(identity.frameLeft, 0)
  assert.equal(identity.frameTop, 0)

  // 头像比框小：框会放大，并且相对头像向外扩展，装饰可以超出圆形边界。
  const smallerAvatar = resolveAvatarFrameForAvatar(80, { avatarScale: 0.8, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 1 })
  assert.equal(smallerAvatar.frameSize, 100)
  assert.equal(smallerAvatar.frameLeft, -10)
  assert.equal(smallerAvatar.frameTop, -10)

  const offset = resolveAvatarFrameForAvatar(100, { avatarScale: 1, avatarOffsetX: 10, avatarOffsetY: -10, frameScale: 1 })
  assert.equal(offset.frameLeft, -10)
  assert.equal(offset.frameTop, 10)

  // 反算：预览用同一个 placement 得到的头像尺寸与正向换算互逆。
  const preview = resolveAvatarFramePreview(100, { avatarScale: 0.8, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 1 })
  assert.equal(preview.avatarSize, 80)
  assert.equal(preview.avatarLeft, 10)
  assert.equal(preview.avatarTop, 10)

  // 超出后台允许范围的参数会被收敛，避免头像被推出可视区域。
  const clamped = normalizeAvatarFramePlacement({ avatarScale: 9, avatarOffsetX: -200, avatarOffsetY: 200, frameScale: 0.01 })
  assert.equal(clamped.avatarScale, 2)
  assert.equal(clamped.avatarOffsetX, -50)
  assert.equal(clamped.avatarOffsetY, 50)
  assert.equal(clamped.frameScale, 0.5)
})

test('有效期：永久、按天、指定截止，全部以服务端时间为准', () => {
  const from = new Date('2026-12-03T10:00:00.000Z')
  assert.equal(resolveAvatarFrameExpiry({ validityType: 'PERMANENT', from }), null)
  assert.equal(
    resolveAvatarFrameExpiry({ validityType: 'DAYS', validityDays: 7, from })?.toISOString(),
    '2026-12-10T10:00:00.000Z',
  )
  assert.equal(
    resolveAvatarFrameExpiry({ validityType: 'FIXED_DATE', expiresAt: '2027-01-01T15:59:59.000Z', from })?.toISOString(),
    '2027-01-01T15:59:59.000Z',
  )
  // 非法的天数或缺失的固定时间不能变成“永久有效”。
  assert.equal(resolveAvatarFrameExpiry({ validityType: 'DAYS', validityDays: 0, from }), null)
  assert.equal(resolveAvatarFrameExpiry({ validityType: 'FIXED_DATE', expiresAt: null, from }), null)

  const now = new Date('2026-12-03T10:00:00.000Z')
  assert.equal(resolveUserAvatarFrameStatus({ status: 'ACTIVE', expiresAt: null }, now), 'ACTIVE')
  assert.equal(resolveUserAvatarFrameStatus({ status: 'ACTIVE', expiresAt: '2026-12-03T09:59:59.000Z' }, now), 'EXPIRED')
  assert.equal(resolveUserAvatarFrameStatus({ status: 'ACTIVE', expiresAt: '2026-12-03T10:00:01.000Z' }, now), 'ACTIVE')
  // 收回状态不受到期时间影响。
  assert.equal(resolveUserAvatarFrameStatus({ status: 'REVOKED', expiresAt: null }, now), 'REVOKED')

  assert.equal(formatAvatarFrameRemaining(null, now), '永久有效')
  assert.equal(formatAvatarFrameRemaining('2026-12-02T10:00:00.000Z', now), '已过期')
  assert.equal(formatAvatarFrameRemaining('2026-12-10T10:00:00.000Z', now), '剩余 7 天')
})

test('统一发放服务：服务端校验所有权、有效期，并用幂等键去重', () => {
  const service = read('lib/avatar-frame-service.ts')

  assert.match(service, /avatarFrameGrantKey/)
  assert.match(service, /P2002/)
  assert.match(service, /SELECT \\`id\\` FROM \\`User\\` WHERE \\`id\\` = \$\{userId\} FOR UPDATE/)
  // 佩戴只接受“自己的一条获得记录”，并复核状态与到期时间。
  assert.match(service, /where: \{ id: userAvatarFrameId, userId \}/)
  assert.match(service, /resolveUserAvatarFrameStatus\(record, now\) !== 'ACTIVE'/)
  assert.match(service, /record\.AvatarFrame\.status !== 'ACTIVE'/)
  // 过期清理会同时解除佩戴。
  assert.match(service, /where: \{ equippedAvatarFrameId: \{ in: ids \} \}, data: \{ equippedAvatarFrameId: null \}/)
  // 批量读取避免 N+1：一次 in 查询取回所有 uid 的佩戴状态。
  assert.match(service, /uid: \{ in: unique \}/)
  // 公开信息只含展示参数，不含发放记录。
  assert.doesNotMatch(service, /export async function getEquippedAvatarFramesByUids[\s\S]{0,600}grantReason/)
})

test('用户与后台接口：各自独立鉴权，收藏馆不能读他人数据', () => {
  const collection = read('app/api/avatar-frames/route.ts')
  const equip = read('app/api/avatar-frames/equip/route.ts')
  const publicFrame = read('app/api/avatar-frames/[frameId]/route.ts')
  const adminList = read('app/api/admin/avatar-frames/route.ts')
  const adminDetail = read('app/api/admin/avatar-frames/[frameId]/route.ts')
  const adminGrants = read('app/api/admin/avatar-frames/[frameId]/grants/route.ts')
  const upload = read('app/api/admin/avatar-frames/upload/route.ts')

  assert.match(collection, /requireRequestUser\(request\)/)
  assert.doesNotMatch(collection, /searchParams|uid/)
  assert.match(equip, /requireRequestUser\(request\)/)
  assert.match(equip, /rejectInvalidRequestOrigin\(request\)/)
  assert.match(equip, /equipAvatarFrame\(guard\.user\.id, userAvatarFrameId\)/)
  assert.match(publicFrame, /where: \{ id: frameId, status: 'ACTIVE' \}/)

  for (const route of [adminList, adminDetail, adminGrants, upload]) {
    assert.match(route, /requireAdmin\('avatar_frame_manage'\)/)
  }
  for (const route of [adminList, adminDetail, adminGrants, upload]) {
    assert.doesNotMatch(route, /requireAdmin\('activity_manage'\)|requireAdmin\('site_config_manage'\)/)
  }
  // 删除需要二次确认，且被持有时拒绝。
  assert.match(adminDetail, /body\?\.confirm !== true/)
  assert.match(adminDetail, /_count: \{ select: \{ UserAvatarFrame: true, ActivityReward: true \} \}/)
  assert.match(adminDetail, /不能删除；可改为停用/)

  // 上传：真实字节校验、透明通道、尺寸与大小限制，禁止外部地址。
  assert.match(upload, /validateAvatarFramePng\(buffer,particle \? 'particle' : 'frame'\)/)
  const pngValidation=read('lib/avatar-frame-image-validation.ts')
  assert.match(pngValidation, /89504e470d0a1a0a/)
  assert.match(pngValidation, /metadata\.format !== 'png'/)
  assert.match(pngValidation, /metadata\.hasAlpha/)
  assert.match(upload, /AVATAR_FRAME_MAX_FILE_SIZE/)
  assert.match(pngValidation, /purpose === 'frame' && width !== height/)
  assert.doesNotMatch(upload, /imageUrl: body|body\.imageUrl/)

  // 后台发放允许只传 UID：有效期必须回落到头像框默认配置，
  // 否则“按默认值发放”会直接 400（浏览器验收曾暴露该缺陷）。
  assert.match(adminGrants, /requestedDays/)
  assert.match(adminGrants, /frame\.defaultValidityDays/)
  assert.match(adminGrants, /frame\.defaultExpiresAt/)
})

test('全站头像统一接入：只有 SafeAvatar 一个渲染入口，避免每个页面各写一套', () => {
  const safeAvatar = read('components/SafeAvatar.tsx')
  const layer = read('components/avatar/AvatarFrameLayer.tsx')
  const client = read('lib/avatar-frame-client.ts')

  assert.match(safeAvatar, /import \{ AvatarFrameLayer, useAvatarFrame \}/)
  assert.match(safeAvatar, /if \(!activeFrame\) return avatar/)
  assert.match(layer, /resolveAvatarFrameForAvatar/)
  assert.match(layer, /aria-hidden="true"/)

  // 没有头像框时保持旧结构；装饰层不拦截点击。
  assert.match(safeAvatar, /没有头像框时 DOM 结构与旧版完全一致/)
  assert.match(read('app/globals.css'), /\.avatar-frame-layer\{position:absolute;display:block;pointer-events:none;z-index:2\}/)

  // 全站只允许一个组件实现叠加层：几何计算只在 AvatarFrameLayer 内调用，
  // 页面与 SafeAvatar 都不得自行编写头像框定位逻辑。
  assert.equal((layer.match(/resolveAvatarFrameForAvatar/g) || []).length, 2, '几何计算只在叠加层内使用（导入 + 调用）')
  assert.doesNotMatch(safeAvatar, /resolveAvatarFrame/, 'SafeAvatar 不重复实现定位')
  assert.doesNotMatch(client, /resolveAvatarFrame/, '注册表不参与定位计算')

  // 批量读取：一次请求带全部 uid，避免每个头像一次数据库查询。
  assert.match(client, /\/api\/avatar-frames\/equipped\?uids=\$\{uids\.join\(','\)\}/)
  assert.match(client, /BATCH_SIZE = 120/)
  assert.match(client, /applyConfirmedAvatarFrame/); assert.match(client, /getCachedAvatarFrame\(uid/);

  // 未登录访客同样要看到头像框：公开批量接口必须在中间件放行名单里。
  assert.match(read('middleware.ts'), /pathname === '\/api\/avatar-frames\/equipped'\) return true/)
})

test('活动奖励：只在核销/活动结束后发放，幂等且不因仅报名提前发放', () => {
  const rewards = read('lib/activity-avatar-frame-rewards.ts')
  const registration = read('lib/activity-registration.ts')
  const redemption = read('lib/activity-redemption.ts')
  const dailyJob = read('app/api/internal/daily-jobs/activity-auto-checkin/route.ts')
  const config = read('lib/activity-avatar-frame-config.ts')

  assert.match(rewards, /hasValidActivityParticipation/)
  assert.match(rewards, /activity\.verificationMode === 'NONE' && \(!activity\.endsAt \|\| now < activity\.endsAt\)/)
  assert.match(rewards, /checkInSource: \{ in: \['MANUAL', 'QR'\] as const \}, verifiedAt: \{ not: null \}/)
  assert.match(rewards, /grantAvatarFrameWithDb/)
  assert.match(rewards, /allowRepeat/)
  assert.match(rewards, /FOR UPDATE/)

  // 三个既有触发点都接入了头像框，签名与勋章奖励一致。
  assert.match(registration, /grantEligibleActivityAvatarFrames\(\{ activityId: input\.activityId, registrationId: result\.registrationId \}\)/)
  assert.match(redemption, /grantEligibleActivityAvatarFrames\(\{ activityId, registrationId: transactionResult\.registrationId \}\)/)
  assert.match(dailyJob, /grantEligibleActivityAvatarFrames\(\{ activityId, batchSize \}\)/)

  // 活动配置：独立表、独立同步函数，不写入 ActivityReward（勋章）。
  assert.match(config, /tx\.activityAvatarFrameReward\.upsert/)
  assert.doesNotMatch(config, /activityReward\.(create|upsert)/)
})

test('获得头像框会发系统通知，且按发放记录幂等', () => {
  const service = read('lib/avatar-frame-service.ts')
  assert.match(service, /key: `avatar-frame:\$\{input\.recordId\}`/)
  assert.match(service, /upsertNotificationWithDb/)
  assert.match(service, /type: 'SYSTEM'/)
  assert.match(service, /link: '\/profile\/avatar-frames'/)
  assert.match(service, /notifiedAt: new Date\(\)/)
})

test('收藏馆入口与后台入口已注册，权限独立于外观配置', () => {
  const permissions = read('lib/admin-permission-config.ts')
  const navigation = read('lib/admin-navigation.ts')
  const profile = read('components/profile/ProfileExperience.tsx')

  assert.match(permissions, /key: 'avatar_frame_manage'/)
  assert.match(permissions, /'\/admin\/avatar-frames': 'avatar_frame_manage'/)
  assert.match(navigation, /href: '\/admin\/avatar-frames'/)
  assert.match(profile, /href="\/profile\/avatar-frames">我的头像框/)
})

// The mobile post top bar has a separate server-provided author slot, not the desktop identity.
test('mobile post author slot uses the same SafeAvatar and keeps decorations outside the circular avatar',()=>{
 const post=read('app/posts/[postId]/page.tsx')
 assert.match(post,/const authorAvatarNode = <SafeAvatar/)
 assert.match(post,/uid=\{isArchivedAuthor\?undefined:post.User.uid\}/)
 assert.match(post,/showFrame=\{!isArchivedAuthor\}/)
 assert.match(read('app/globals.css'),/\.post-detail-author-avatar:has\(>\.avatar-frame-host\)\{overflow:visible/)
})

test('avatar frame canvas preserves live scale and offsets and keeps asymmetric art in bounds', () => {
  const placements = [
    { avatarScale: 0.86, avatarOffsetX: -4, avatarOffsetY: 6, frameScale: 1.12 },
    { avatarScale: 0.3, avatarOffsetX: 50, avatarOffsetY: -50, frameScale: 2 },
    { avatarScale: 2, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 0.5 },
  ]
  for (const dimensions of [[44, 32], [90, 90], [200, 200]]) {
    for (const placement of placements) {
      const [canvas, max] = dimensions
      const fitted = fitAvatarFrameForAvatar(canvas, max, placement)
      const live = resolveAvatarFrameForAvatar(fitted.avatarSize, placement)
      assert.equal(fitted.avatarLeft + fitted.avatarSize / 2, canvas / 2)
      assert.equal(fitted.avatarTop + fitted.avatarSize / 2, canvas / 2)
      assert.equal(fitted.frameSize, live.frameSize)
      assert.ok(Math.abs(fitted.frameLeft - fitted.avatarLeft - live.frameLeft) < 0.000001)
      assert.ok(Math.abs(fitted.frameTop - fitted.avatarTop - live.frameTop) < 0.000001)
      assert.ok(fitted.frameLeft >= -0.000001 && fitted.frameLeft + fitted.frameSize <= canvas + 0.000001)
      assert.ok(fitted.frameTop >= -0.000001 && fitted.frameTop + fitted.frameSize <= canvas + 0.000001)
    }
  }
})
