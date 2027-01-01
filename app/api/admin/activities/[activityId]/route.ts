import { revalidatePath } from 'next/cache'
import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { activitySelect, serializeActivityRow, type ActivityRow } from '@/lib/activity-data'
import { adminAuditOperations, createAdminActionAudit } from '@/lib/admin-audit'
import { checkBannedWords, CONTENT_CONTAINS_BANNED_WORD, BANNED_WORD_MESSAGE } from '@/lib/content-moderation'
import { normalizeActivityInput, type ActivityEditableValues } from '@/lib/activity-validation'
import { ActivityConfigurationError, ActivityRegistrationError, cancelActivityInTransaction, getActivityRegistrationQuestions, syncActivityRegistrationQuestions, syncActivityReward } from '@/lib/activity-registration'
import { ActivityMaterialConfigurationError, syncActivityLinkedMaterial } from '@/lib/activity-material'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { grantEligibleActivityBadges } from '@/lib/activity-badge-rewards'
import { grantEligibleActivityAvatarFrames } from '@/lib/activity-avatar-frame-rewards'
import { loadActivityAvatarFrameRewards, syncActivityAvatarFrameReward } from '@/lib/activity-avatar-frame-config'
import { normalizeTopicActivityConfig } from '@/lib/topic-activity-config'
import { syncActivityPostInTransaction } from '@/lib/topic-activity'
import { assertTopicLotteryActivityWindow } from '@/lib/topic-activity-v2-lottery'
import { TopicLotteryError } from '@/lib/topic-activity-v2-lottery-config'

export const dynamic = 'force-dynamic'

const activityIdPattern = /^[A-Za-z0-9_-]{8,128}$/

function editableActivity(activity: ActivityRow): ActivityEditableValues {
  return {
    title: activity.title,
    subtitle: activity.subtitle,
    description: activity.description,
    type: activity.type,
    status: activity.status,
    coverUrl: activity.coverUrl,
    bannerUrl: activity.bannerUrl,
    locationName: activity.locationName,
    locationAddress: activity.locationAddress,
    onlineUrl: activity.onlineUrl,
    registrationFee: activity.registrationFee,
    allowReregistration: activity.allowReregistration,
    feeDescription: activity.feeDescription,
    linkedMaterialId: activity.linkedMaterial?.id || null,
    startsAt: activity.startsAt,
    endsAt: activity.endsAt,
    registrationStartAt: activity.registrationStartAt,
    registrationEndAt: activity.registrationEndAt,
    verificationMode: activity.verificationMode,
    signupLimit: activity.signupLimit,
    organizer: activity.organizer,
    contactInfo: activity.contactInfo,
    isFeatured: activity.isFeatured,
    isPinned: activity.isPinned,
    sortOrder: activity.sortOrder,
  }
}

function changedFields(before: ActivityEditableValues, after: ActivityEditableValues) {
  const keys: Array<keyof ActivityEditableValues> = [
    'title', 'subtitle', 'description', 'type', 'status', 'coverUrl', 'bannerUrl', 'locationName', 'locationAddress', 'onlineUrl',
    'startsAt', 'endsAt', 'registrationStartAt', 'registrationEndAt', 'verificationMode', 'signupLimit', 'registrationFee', 'allowReregistration', 'feeDescription', 'linkedMaterialId', 'organizer', 'contactInfo', 'isFeatured', 'isPinned', 'sortOrder',
  ]
  return keys.filter((key) => {
    const left = before[key]
    const right = after[key]
    if (left instanceof Date || right instanceof Date) return (left instanceof Date ? left.getTime() : left) !== (right instanceof Date ? right.getTime() : right)
    return left !== right
  }) as string[]
}

function moderationText(value: ActivityEditableValues) {
  return [value.title, value.subtitle, value.description, value.feeDescription, value.locationName, value.locationAddress, value.organizer, value.contactInfo].filter(Boolean).join('\n')
}

async function getActivity(activityId: string) {
  return prisma.activity.findUnique({ where: { id: activityId }, select: {...activitySelect,TopicSuggestionProgram:{select:{activityId:true}}} })
}

async function assertLotterySchedulesFitActivityEnd(tx: Prisma.TransactionClient, activityId: string, activityEndAt: Date | null) {
  const conflictingLottery = await tx.lottery.findFirst({
    where: {
      activityId,
      // V2 uses an evidence cutoff followed by a later draw; its own window
      // and fairness guards apply above. Keep this legacy constraint for legacy lotteries only.
      TopicLottery: { is: null },
      status: { in: ['DRAFT', 'SCHEDULED'] },
      drawAt: activityEndAt ? { gte: activityEndAt } : { not: null },
    },
    select: { id: true },
  })
  if (conflictingLottery) throw new ActivityConfigurationError('活动结束时间必须晚于已有抽奖开奖时间，请先调整抽奖时间。')
}

async function cancelPendingTopicActivityRewards(tx: Prisma.TransactionClient, activityId: string) {
  await tx.topicActivityRewardGrant.updateMany({
    where: { activityId, status: { in: ['PENDING', 'FAILED', 'PROCESSING'] } },
    data: { status: 'CANCELLED', errorMessage: '活动已取消' },
  })
  const affectedParticipations = await tx.topicActivityParticipation.findMany({
    where: { activityId, rewardStatus: { in: ['PENDING', 'FAILED', 'PARTIAL', 'PROCESSING'] } },
    select: { id: true, RewardGrants: { select: { status: true } } },
  })
  for (const participation of affectedParticipations) {
    const grants = participation.RewardGrants.map((grant) => grant.status)
    const grantedCount = grants.filter((status) => status === 'GRANTED').length
    const rewardStatus = grantedCount === grants.length && grants.length > 0
      ? 'GRANTED'
      : grantedCount > 0 ? 'PARTIAL' : 'CANCELLED'
    await tx.topicActivityParticipation.update({ where: { id: participation.id }, data: { rewardStatus } })
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ activityId: string }> }) {
  const guard = await requireAdmin('activity_manage')
  if (!guard.user) return guard.response
  const { activityId } = await params
  if (!activityIdPattern.test(activityId)) return NextResponse.json({ message: '活动不存在' }, { status: 404 })
  const activity = await getActivity(activityId)
  if (!activity) return NextResponse.json({ message: '活动不存在' }, { status: 404 })
  const [questions, reward, avatarFrameRewards] = await Promise.all([
    getActivityRegistrationQuestions(prisma, activityId),
    prisma.activityReward.findUnique({ where: { activityId_type: { activityId, type: 'BADGE' } }, select: { badgeId: true, enabled: true, badgeGrantAt: true, Badge: { select: { id: true, name: true, code: true } } } }),
    loadActivityAvatarFrameRewards(prisma, [activityId]),
  ])
  return NextResponse.json({
    activity: serializeActivityRow(activity, new Date(), true),
    registrationQuestions: questions,
    formSchema: activity.formSchema,
    activityReward: reward ? { badgeId: reward.badgeId, enabled: reward.enabled, badgeGrantAt: reward.badgeGrantAt?.toISOString() || null, badge: reward.Badge } : null,
    avatarFrameReward: avatarFrameRewards[activityId] || null,
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ activityId: string }> }) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('activity_manage')
  if (!guard.user) return guard.response
  const { activityId } = await params
  if (!activityIdPattern.test(activityId)) return NextResponse.json({ message: '活动不存在' }, { status: 404 })
  const current = await getActivity(activityId)
  if (!current) return NextResponse.json({ message: '活动不存在' }, { status: 404 })
  if(current.TopicSuggestionProgram)return NextResponse.json({code:'TOPIC_SUGGESTION_ONLY',message:'请使用建议征集专用管理入口'},{status:409})
  const body = await request.json().catch(() => null)
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
  const normalized = normalizeActivityInput(body, editableActivity(current))
  if (!normalized.valid) return NextResponse.json({ message: normalized.message }, { status: 400 })
  const currentRewardBadgeIds = Array.isArray(current.rewardBadgeIds) ? current.rewardBadgeIds.filter((id): id is string => typeof id === 'string') : []
  const existingTopicConfig = {
    pinToPlaza: current.pinToPlaza,
    participationRule: current.participationRule,
    participationMode: current.participationMode,
    allowImageAttachments: current.allowImageAttachments,
    formSchema: current.formSchema,
    rewardGrantMode: current.rewardGrantMode,
    rewardGrantAt: current.rewardGrantAt,
    rewardPoints: current.rewardPoints,
    rewardBadgeIds: currentRewardBadgeIds,
  }
  const topicConfig = normalizeTopicActivityConfig(input, normalized.value.type, existingTopicConfig)
  if (!topicConfig.valid) return NextResponse.json({ message: topicConfig.message }, { status: 400 })
  if (normalized.value.type === 'TOPIC_ACTIVITY' && normalized.value.status === 'PUBLISHED' && !topicConfig.value.participationRule) return NextResponse.json({ message: '请填写话题活动参与方式' }, { status: 400 })
  if (topicConfig.value.participationRule && (await checkBannedWords(topicConfig.value.participationRule)).blocked) return NextResponse.json({ error: CONTENT_CONTAINS_BANNED_WORD, message: BANNED_WORD_MESSAGE }, { status: 400 })
  if (current.status === 'CANCELLED' && normalized.value.status !== 'CANCELLED') {
    return NextResponse.json({ code: 'ACTIVITY_CANCELLED', message: '已取消的活动不能恢复或重新发布' }, { status: 409 })
  }
  if ((await checkBannedWords(moderationText(normalized.value))).blocked) {
    return NextResponse.json({ error: CONTENT_CONTAINS_BANNED_WORD, message: BANNED_WORD_MESSAGE }, { status: 400 })
  }

  const fields = [
    ...changedFields(editableActivity(current), normalized.value),
    ...(current.pinToPlaza !== topicConfig.value.pinToPlaza ? ['pinToPlaza'] : []),
    ...(current.participationRule !== topicConfig.value.participationRule ? ['participationRule'] : []),
    ...(current.participationMode !== topicConfig.value.participationMode ? ['participationMode'] : []),
    ...(current.allowImageAttachments !== topicConfig.value.allowImageAttachments ? ['allowImageAttachments'] : []),
    ...(JSON.stringify(current.formSchema ?? null) !== JSON.stringify(topicConfig.value.formSchema) ? ['formSchema'] : []),
    ...(current.rewardGrantMode !== topicConfig.value.rewardGrantMode ? ['rewardGrantMode'] : []),
    ...(current.rewardGrantAt?.getTime() !== topicConfig.value.rewardGrantAt?.getTime() ? ['rewardGrantAt'] : []),
    ...(current.rewardPoints !== topicConfig.value.rewardPoints ? ['rewardPoints'] : []),
    ...(JSON.stringify(currentRewardBadgeIds) !== JSON.stringify(topicConfig.value.rewardBadgeIds) ? ['rewardBadgeIds'] : []),
  ]
  // Existing entitlements remain immutable. Timing changes apply only to unpaid
  // ledgers; the dispatcher rechecks the current schedule under the Activity lock.
  const rewardConfigChanged = fields.some((field) => ['rewardPoints', 'rewardBadgeIds'].includes(field))
  if (rewardConfigChanged && current.type === 'TOPIC_ACTIVITY') {
    const existingParticipationCount = await prisma.topicActivityParticipation.count({ where: { activityId } })
    if (existingParticipationCount > 0) return NextResponse.json({ code: 'TOPIC_REWARD_LOCKED', message: '已有用户获得话题活动参与资格，奖励定义暂不能修改' }, { status: 409 })
  }
  const now = new Date()
  const publishedAt = normalized.value.status === 'PUBLISHED'
    ? (current.status === 'PUBLISHED' ? current.publishedAt || now : now)
    : null
  const operationType = current.status !== normalized.value.status
    ? normalized.value.status === 'PUBLISHED'
      ? adminAuditOperations.ACTIVITY_PUBLISH
      : normalized.value.status === 'CANCELLED'
        ? adminAuditOperations.ACTIVITY_CANCEL
        : adminAuditOperations.ACTIVITY_UNPUBLISH
    : adminAuditOperations.ACTIVITY_UPDATE

  try {
    const transactionResult = await prisma.$transaction(async (tx) => {
      const { linkedMaterialId, ...activityData } = normalized.value
      await tx.$queryRaw<Array<{ id: string }>>`SELECT \`id\` FROM \`Activity\` WHERE \`id\` = ${activityId} FOR UPDATE`
      const lockedCurrent = await tx.activity.findUnique({ where: { id: activityId }, select: {
        status: true, type: true, annualMemoirConfig: { select: { year: true, publishedYear: true } },
      } })
      if (!lockedCurrent) throw new ActivityRegistrationError('ACTIVITY_NOT_FOUND', '活动不存在', 404)
      await assertTopicLotteryActivityWindow(tx, activityId, { ...normalized.value, ...topicConfig.value })
      if (lockedCurrent.status === 'CANCELLED' && normalized.value.status !== 'CANCELLED') {
        throw new ActivityRegistrationError('ACTIVITY_CANCELLED', '已取消的活动不能恢复或重新发布', 409)
      }
      if (lockedCurrent.status === 'CANCELLED' && normalized.value.status === 'CANCELLED') {
        if (lockedCurrent.type === 'TOPIC_ACTIVITY') {
          await syncActivityPostInTransaction(tx, activityId, now)
          await cancelPendingTopicActivityRewards(tx, activityId)
        }
        return {
          activity: await tx.activity.findUniqueOrThrow({ where: { id: activityId }, select: activitySelect }),
          cancellation: null,
          alreadyCancelled: true,
        }
      }
      if (rewardConfigChanged && lockedCurrent.type === 'TOPIC_ACTIVITY') {
        const lockedParticipationCount = await tx.topicActivityParticipation.count({ where: { activityId } })
        if (lockedParticipationCount > 0) throw new ActivityRegistrationError('TOPIC_REWARD_LOCKED', '已有用户获得话题活动参与资格，奖励定义暂不能修改', 409)
      }
      // Cancelling is a terminal business action and must not be blocked by
      // an unrelated legacy lottery schedule that would otherwise prevent a
      // normal activity edit.
      if (normalized.value.status !== 'CANCELLED') await assertLotterySchedulesFitActivityEnd(tx, activityId, normalized.value.endsAt)
      const memoir = lockedCurrent.annualMemoirConfig
      if (memoir) {
        if (normalized.value.type !== 'TOPIC_ACTIVITY') throw new ActivityConfigurationError('年度活动必须保留年度活动类型。')
        const publishedYear = normalized.value.status === 'PUBLISHED' ? memoir.year : null
        if (memoir.publishedYear !== publishedYear && normalized.value.status !== 'CANCELLED') {
          try {
            // MySQL enforces the same unique slot for competing activity IDs.
            await tx.annualMemoirConfig.update({ where: { activityId }, data: { publishedYear } })
          } catch (error) {
            if (publishedYear !== null && error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
              throw new ActivityRegistrationError('ANNUAL_MEMOIR_ALREADY_PUBLISHED', `${publishedYear} 年度回忆录已有正式活动，请先处理现有活动。`, 409)
            }
            throw error
          }
        }
      }
      const updated = await tx.activity.update({
        where: { id: activityId },
        data: {
          ...activityData,
          ...topicConfig.value,
          publishedAt,
          updatedById: guard.user.id,
        },
        select: activitySelect,
      })
      if (normalized.value.status !== 'CANCELLED') await syncActivityLinkedMaterial(tx, { activityId, linkedMaterialId, startsAt: updated.startsAt, endsAt: updated.endsAt })
      const cancellation = updated.status === 'CANCELLED'
        ? await cancelActivityInTransaction(tx, { activityId: updated.id, adminId: guard.user.id, now })
        : null
      if (updated.status === 'CANCELLED' && updated.type === 'TOPIC_ACTIVITY') {
        await cancelPendingTopicActivityRewards(tx, updated.id)
      }
      if (topicConfig.value.rewardBadgeIds.length) {
        const availableBadges = await tx.badge.count({ where: { id: { in: topicConfig.value.rewardBadgeIds }, isEnabled: true, isActive: true } })
        if (availableBadges !== topicConfig.value.rewardBadgeIds.length) throw new ActivityConfigurationError('奖励勋章中包含不存在或已停用的勋章')
      }
      await syncActivityPostInTransaction(tx, updated.id, now)
      if (Object.prototype.hasOwnProperty.call(input, 'registrationQuestions')) await syncActivityRegistrationQuestions(tx, activityId, input.registrationQuestions)
      if (Object.prototype.hasOwnProperty.call(input, 'activityReward')) await syncActivityReward(tx, activityId, input.activityReward, normalized.value.verificationMode)
      if (Object.prototype.hasOwnProperty.call(input, 'avatarFrameReward')) await syncActivityAvatarFrameReward(tx, activityId, input.avatarFrameReward)
      await createAdminActionAudit(tx, {
        operatorId: guard.user.id,
        action: 'CREATE_ACTIVITY',
        operationType,
        targetType: 'ACTIVITY',
        targetId: updated.id,
        targetTitle: updated.title,
        metadata: { activityId: updated.id, changedFields: fields, fromStatus: current.status, toStatus: updated.status, cancellation: cancellation ? { registrationsCancelled: cancellation.registrations.cancelled, refundedCount: cancellation.registrations.refundedCount, refundedAmount: cancellation.registrations.refundedAmount, lotteriesCancelled: cancellation.lotteriesCancelled } : null } as Prisma.InputJsonValue,
      })
      if (Object.prototype.hasOwnProperty.call(input, 'registrationQuestions')) await createAdminActionAudit(tx, {
        operatorId: guard.user.id,
        action: 'CREATE_ACTIVITY',
        operationType: adminAuditOperations.ACTIVITY_FORM_UPDATE,
        targetType: 'ACTIVITY',
        targetId: updated.id,
        targetTitle: updated.title,
        metadata: { activityId: updated.id, questionCount: Array.isArray(input.registrationQuestions) ? input.registrationQuestions.length : 0 } as Prisma.InputJsonValue,
      })
      if (Object.prototype.hasOwnProperty.call(input, 'activityReward')) await createAdminActionAudit(tx, {
        operatorId: guard.user.id,
        action: 'CREATE_ACTIVITY',
        operationType: adminAuditOperations.ACTIVITY_REWARD_UPDATE,
        targetType: 'ACTIVITY',
        targetId: updated.id,
        targetTitle: updated.title,
        metadata: { activityId: updated.id, activityReward: input.activityReward as Prisma.InputJsonValue } as Prisma.InputJsonValue,
      })
      return { activity: await tx.activity.findUniqueOrThrow({ where: { id: activityId }, select: activitySelect }), cancellation, alreadyCancelled: false }
    })
    if (transactionResult.activity.status !== 'CANCELLED') {
      try {
        await grantEligibleActivityBadges({ activityId })
      } catch (error) {
        console.error('[admin.activities.update.badge-reward-compensation]', { activityId, error })
      }
      try {
        await grantEligibleActivityAvatarFrames({ activityId })
      } catch (error) {
        console.error('[admin.activities.update.avatar-frame-reward-compensation]', { activityId, error })
      }
    }
    revalidatePath('/activities')
    revalidatePath(`/activities/${activityId}`)
    revalidatePath('/')
    const cancellation = transactionResult.cancellation ? {
      registrationsCancelled: transactionResult.cancellation.registrations.cancelled,
      refundedCount: transactionResult.cancellation.registrations.refundedCount,
      refundedAmount: transactionResult.cancellation.registrations.refundedAmount,
      lotteriesCancelled: transactionResult.cancellation.lotteriesCancelled,
    } : null
    return NextResponse.json({
      success: true,
      activityId,
      activity: serializeActivityRow(transactionResult.activity, new Date(), true),
      cancellation,
      alreadyCancelled: transactionResult.alreadyCancelled,
      ...(cancellation || {}),
    })
  } catch (error) {
    if (error instanceof TopicLotteryError) return NextResponse.json({ code: error.code, message: error.message }, { status: error.status })
    if (error instanceof ActivityConfigurationError || error instanceof ActivityMaterialConfigurationError) return NextResponse.json({ message: error.message }, { status: 400 })
    if (error instanceof ActivityRegistrationError) return NextResponse.json({ code: error.code, message: error.message }, { status: error.status })
    console.error('[admin.activities.update]', error instanceof Error ? error.message : error)
    return NextResponse.json({ message: '保存活动失败，请稍后重试' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ activityId: string }> }) {
  const guard = await requireAdmin('activity_manage')
  if (!guard.user) return guard.response
  const { activityId } = await params
  if (!activityIdPattern.test(activityId)) return NextResponse.json({ message: '活动不存在' }, { status: 404 })

  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: {
      id: true,
      title: true,
      status: true,
      linkedMaterial: { select: { id: true, title: true } }, TopicSuggestionProgram:{select:{activityId:true}},
      _count: { select: { ActivityRegistration: true, ActivityFavorite: true, Lottery: true } },
    },
  })
  if (!activity) return NextResponse.json({ message: '活动不存在' }, { status: 404 })
  if(activity.TopicSuggestionProgram)return NextResponse.json({code:'TOPIC_SUGGESTION_ONLY',message:'建议征集不可删除，请在专用管理入口停用'},{status:409})
  if (activity.status !== 'DRAFT' || activity._count.ActivityRegistration > 0 || activity._count.ActivityFavorite > 0 || activity._count.Lottery > 0 || activity.linkedMaterial) {
    return NextResponse.json({ message: activity.linkedMaterial ? '活动已绑定物料，请先解除绑定后再删除' : '已发布、已取消或存在关联数据的活动不能删除，请使用“取消活动”保留历史记录' }, { status: 409 })
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.activity.delete({ where: { id: activityId } })
      await createAdminActionAudit(tx, {
        operatorId: guard.user.id,
        action: 'CREATE_ACTIVITY',
        operationType: adminAuditOperations.ACTIVITY_DELETE,
        targetType: 'ACTIVITY',
        targetId: activityId,
        targetTitle: activity.title,
        metadata: { activityId, status: activity.status } as Prisma.InputJsonValue,
      })
    })
    revalidatePath('/activities')
    revalidatePath('/')
    return NextResponse.json({ ok: true, activityId })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      return NextResponse.json({ message: '活动仍有其他关联数据，不能删除，请使用“取消活动”' }, { status: 409 })
    }
    console.error('[admin.activities.delete]', error instanceof Error ? error.message : error)
    return NextResponse.json({ message: '删除活动失败，请稍后重试' }, { status: 500 })
  }
}
