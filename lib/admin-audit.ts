import type { AdminActionType, Prisma } from '@prisma/client'
import { describePostModerationHistoryError, isMissingPostModerationHistoryTableError } from '@/lib/post-moderation-history'

/** Stable operation names used by the admin operation log UI and filters. */
export const adminAuditOperations = {
  POST_REVIEW_APPROVED: 'POST_REVIEW_APPROVED',
  POST_REVIEW_REJECTED: 'POST_REVIEW_REJECTED',
  POST_FEATURED: 'POST_FEATURED',
  POST_UNFEATURED: 'POST_UNFEATURED',
  POST_PINNED: 'POST_PINNED',
  POST_UNPINNED: 'POST_UNPINNED',
  POST_DELETED: 'POST_DELETED',
  POST_RESTORED: 'POST_RESTORED',
  POST_EDITED: 'POST_EDITED',
  SALON_POST_ADMIN_EDIT: 'SALON_POST_ADMIN_EDIT',
  ECENTER_FEATURES_UPDATED: 'ECENTER_FEATURES_UPDATED',
  LIVE_PHOTO_CONFIG_UPDATED: 'LIVE_PHOTO_CONFIG_UPDATED',
  WEB_POST_VIDEO_SETTINGS_UPDATED: 'WEB_POST_VIDEO_SETTINGS_UPDATED',
  LIVE_PHOTO_CLEANUP: 'LIVE_PHOTO_CLEANUP',
  ACTIVITY_CREATE: 'ACTIVITY_CREATE',
  ACTIVITY_UPDATE: 'ACTIVITY_UPDATE',
  ACTIVITY_PUBLISH: 'ACTIVITY_PUBLISH',
  ACTIVITY_UNPUBLISH: 'ACTIVITY_UNPUBLISH',
  ACTIVITY_CANCEL: 'ACTIVITY_CANCEL',
  ACTIVITY_DELETE: 'ACTIVITY_DELETE',
  ACTIVITY_FORM_UPDATE: 'ACTIVITY_FORM_UPDATE',
  ACTIVITY_REWARD_UPDATE: 'ACTIVITY_REWARD_UPDATE',
  ACTIVITY_NOTIFICATION_SEND: 'ACTIVITY_NOTIFICATION_SEND',
  ACTIVITY_REGISTRATION_CANCEL: 'ACTIVITY_REGISTRATION_CANCEL',
  ACTIVITY_REGISTRATION_VERIFY: 'ACTIVITY_REGISTRATION_VERIFY',
  ACTIVITY_LOTTERY_CREATE: 'ACTIVITY_LOTTERY_CREATE',
  ACTIVITY_LOTTERY_UPDATE: 'ACTIVITY_LOTTERY_UPDATE',
  ACTIVITY_LOTTERY_CANCEL: 'ACTIVITY_LOTTERY_CANCEL',
  ACTIVITY_LOTTERY_DRAW: 'ACTIVITY_LOTTERY_DRAW',
  ACTIVITY_LOTTERY_MANUAL_DRAW: 'LOTTERY_MANUAL_DRAW',
  ACTIVITY_REDEMPTION_CONFIRM: 'ACTIVITY_REDEMPTION_CONFIRM',
  REDEMPTION_CAMPAIGN_CREATE: 'REDEMPTION_CAMPAIGN_CREATE',
  REDEMPTION_CAMPAIGN_UPDATE: 'REDEMPTION_CAMPAIGN_UPDATE',
  REDEMPTION_CAMPAIGN_DELETE: 'REDEMPTION_CAMPAIGN_DELETE',
  REDEMPTION_CAMPAIGN_ARCHIVED: 'REDEMPTION_CAMPAIGN_ARCHIVED',
  REDEMPTION_CODE_GENERATE: 'REDEMPTION_CODE_GENERATE',
  REDEMPTION_CODE_EXPORT: 'REDEMPTION_CODE_EXPORT',
  REDEMPTION_NOTIFICATION_BACKFILL: 'REDEMPTION_NOTIFICATION_BACKFILL',
  CONCERT_EVENT_CREATE: 'CONCERT_EVENT_CREATE',
  CONCERT_EVENT_UPDATE: 'CONCERT_EVENT_UPDATE',
  CONCERT_DISCUSSION_DELETE: 'CONCERT_DISCUSSION_DELETE',
  ANGEL_GIFT_CAMPAIGN_CREATE: 'ANGEL_GIFT_CAMPAIGN_CREATE',
  ANGEL_GIFT_CAMPAIGN_UPDATE: 'ANGEL_GIFT_CAMPAIGN_UPDATE',
  ANGEL_GIFT_CAMPAIGN_STATUS: 'ANGEL_GIFT_CAMPAIGN_STATUS',
  ANGEL_GIFT_PRIZE_UPDATE: 'ANGEL_GIFT_PRIZE_UPDATE',
  ADMIN_GLOBAL_POINTS_GRANT: 'ADMIN_GLOBAL_POINTS_GRANT',
  BETA_GATE_ENABLE: 'BETA_GATE_ENABLE',
  BETA_GATE_DISABLE: 'BETA_GATE_DISABLE',
  BETA_INVITE_CREATE: 'BETA_INVITE_CREATE',
  BETA_INVITE_REVOKE: 'BETA_INVITE_REVOKE',
  BETA_ACTIVATION_REVOKE: 'BETA_ACTIVATION_REVOKE',
  ANYWHERE_DOOR_MANUAL_POST_CREATED: 'ANYWHERE_DOOR_MANUAL_POST_CREATED',
  ANYWHERE_DOOR_MANUAL_POST_DEDUPED: 'ANYWHERE_DOOR_MANUAL_POST_DEDUPED',
  ANYWHERE_DOOR_MANUAL_POST_RECOVERED: 'ANYWHERE_DOOR_MANUAL_POST_RECOVERED',
  ANYWHERE_DOOR_MANUAL_POST_DELETED: 'ANYWHERE_DOOR_MANUAL_POST_DELETED',
} as const

export type AdminAuditOperation = typeof adminAuditOperations[keyof typeof adminAuditOperations]

export const adminAuditOperationLabels: Record<AdminAuditOperation, string> = {
  POST_REVIEW_APPROVED: '审核通过帖子',
  POST_REVIEW_REJECTED: '审核拒绝帖子',
  POST_FEATURED: '设置精华',
  POST_UNFEATURED: '取消精华',
  POST_PINNED: '置顶帖子',
  POST_UNPINNED: '取消置顶',
  POST_DELETED: '删除帖子',
  POST_RESTORED: '恢复帖子',
  POST_EDITED: '管理员编辑帖子',
  SALON_POST_ADMIN_EDIT: '管理员编辑沙龙作品',
  ECENTER_FEATURES_UPDATED: '更新 E院中心功能入口',
  LIVE_PHOTO_CONFIG_UPDATED: '更新实况照片媒体配置',
  WEB_POST_VIDEO_SETTINGS_UPDATED: '更新视频发布设置',
  LIVE_PHOTO_CLEANUP: '清理无引用实况照片资源',
  ACTIVITY_CREATE: '创建活动',
  ACTIVITY_UPDATE: '编辑活动',
  ACTIVITY_PUBLISH: '发布活动',
  ACTIVITY_UNPUBLISH: '撤下活动',
  ACTIVITY_CANCEL: '取消活动',
  ACTIVITY_DELETE: '删除活动',
  ACTIVITY_FORM_UPDATE: '更新活动报名表',
  ACTIVITY_REWARD_UPDATE: '更新活动核销奖励',
  ACTIVITY_NOTIFICATION_SEND: '向活动报名用户发送通知',
  ACTIVITY_REGISTRATION_CANCEL: '取消活动报名',
  ACTIVITY_REGISTRATION_VERIFY: '核销活动报名',
  ACTIVITY_LOTTERY_CREATE: '创建活动抽奖',
  ACTIVITY_LOTTERY_UPDATE: '编辑活动抽奖',
  ACTIVITY_LOTTERY_CANCEL: '取消活动抽奖',
  ACTIVITY_LOTTERY_DRAW: '活动抽奖开奖',
  LOTTERY_MANUAL_DRAW: '管理员立即开奖',
  ACTIVITY_REDEMPTION_CONFIRM: '确认活动权益核销',
  REDEMPTION_CAMPAIGN_CREATE: '创建兑换码活动',
  REDEMPTION_CAMPAIGN_UPDATE: '编辑兑换码活动',
  REDEMPTION_CAMPAIGN_DELETE: '删除兑换码活动',
  REDEMPTION_CAMPAIGN_ARCHIVED: '归档兑换码活动',
  REDEMPTION_CODE_GENERATE: '生成兑换码',
  REDEMPTION_CODE_EXPORT: '导出兑换码',
  REDEMPTION_NOTIFICATION_BACKFILL: '补发兑换成功通知',
  CONCERT_EVENT_CREATE: '创建演唱会专题',
  CONCERT_EVENT_UPDATE: '更新演唱会专题',
  CONCERT_DISCUSSION_DELETE: '删除 Recording Sessions 评论',
  ANGEL_GIFT_CAMPAIGN_CREATE: '创建天使的礼物主题',
  ANGEL_GIFT_CAMPAIGN_UPDATE: '编辑天使的礼物主题',
  ANGEL_GIFT_CAMPAIGN_STATUS: '更新天使的礼物主题状态',
  ANGEL_GIFT_PRIZE_UPDATE: '更新天使的礼物奖池',
  ADMIN_GLOBAL_POINTS_GRANT: '全站发放挂号费',
  BETA_GATE_ENABLE: '开启 Android 内测准入',
  BETA_GATE_DISABLE: '关闭 Android 内测准入',
  BETA_INVITE_CREATE: '创建 Android 内测码',
  BETA_INVITE_REVOKE: '撤销 Android 内测码',
  BETA_ACTIVATION_REVOKE: '撤销 Android 内测设备资格',
  ANYWHERE_DOOR_MANUAL_POST_CREATED: '手动补录随意门动态',
  ANYWHERE_DOOR_MANUAL_POST_DEDUPED: '随意门补录去重命中',
  ANYWHERE_DOOR_MANUAL_POST_RECOVERED: '手动补录恢复失败随意门动态',
  ANYWHERE_DOOR_MANUAL_POST_DELETED: '删除手动补录随意门动态',
}

type AuditDatabaseClient = Pick<Prisma.TransactionClient, 'user' | 'adminAction' | 'postModerationHistory'>

type UserSnapshot = {
  id: string
  uid: number
  username: string
  nickname: string
  Profile: { displayName: string | null } | null
}

const userSnapshotSelect = {
  id: true,
  uid: true,
  username: true,
  nickname: true,
  Profile: { select: { displayName: true } },
} as const

export async function getAuditUserSnapshot(tx: AuditDatabaseClient, userId: string): Promise<UserSnapshot> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: userSnapshotSelect })
  if (!user) throw new Error('AUDIT_OPERATOR_NOT_FOUND')
  return user
}

export function userSnapshotName(user: Pick<UserSnapshot, 'nickname' | 'Profile'>) {
  return user.nickname?.trim() || 'E院用户'
}

export async function createAdminActionAudit(
  tx: AuditDatabaseClient,
  input: {
    operatorId: string
    action: AdminActionType
    operationType: AdminAuditOperation
    targetType: string
    targetId: string
    targetTitle?: string | null
    targetUserId?: string | null
    targetUserName?: string | null
    targetUserUid?: number | null
    reason?: string | null
    metadata?: Prisma.InputJsonValue
  },
) {
  const operator = await getAuditUserSnapshot(tx, input.operatorId)
  return tx.adminAction.create({
    data: {
      adminId: operator.id,
      operatorName: userSnapshotName(operator),
      operatorUsername: operator.username,
      operatorUid: operator.uid,
      action: input.action,
      operationType: input.operationType,
      targetType: input.targetType,
      targetId: input.targetId,
      targetTitle: input.targetTitle || null,
      targetUserId: input.targetUserId || null,
      targetUserName: input.targetUserName || null,
      targetUserUid: input.targetUserUid ?? null,
      postId: input.targetType === 'POST' ? input.targetId : null,
      reason: input.reason || null,
      result: 'SUCCESS',
      metadata: input.metadata,
    },
  })
}

export type PostModerationHistoryAction = 'SUBMITTED' | 'EDITED' | 'REVIEW_APPROVED' | 'REVIEW_REJECTED'

export async function createPostModerationHistory(
  tx: AuditDatabaseClient,
  input: {
    postId: string
    actorId: string
    action: PostModerationHistoryAction
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'VIOLATION'
    titleSnapshot?: string | null
    rejectionReason?: string | null
  },
) {
  try {
    const actor = await getAuditUserSnapshot(tx, input.actorId)
    return await tx.postModerationHistory.create({
      data: {
        postId: input.postId,
        actorId: actor.id,
        actorName: userSnapshotName(actor),
        actorUsername: actor.username,
        actorUid: actor.uid,
        action: input.action,
        status: input.status,
        titleSnapshot: input.titleSnapshot || null,
        rejectionReason: input.rejectionReason || null,
      },
    })
  } catch (error) {
    if (!isMissingPostModerationHistoryTableError(error)) throw error
    console.error('[post-moderation-history.write]', {
      postId: input.postId,
      action: input.action,
      status: input.status,
      optionalTableMissing: true,
      error: describePostModerationHistoryError(error),
    })
    return null
  }
}
