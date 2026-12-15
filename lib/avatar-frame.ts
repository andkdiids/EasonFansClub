/**
 * 头像框：客户端与服务端共享的类型、几何计算与有效期规则。
 *
 * 该文件不依赖 Prisma 与 Node API，可直接被客户端组件引用。
 * 所有时间判断都由调用方传入服务端时间（now），浏览器只负责展示。
 */

import type { AvatarFrameEffectsConfig } from '@/lib/avatar-frame-effects'

export const AVATAR_FRAME_STATUSES = ['ACTIVE', 'DISABLED'] as const
export type AvatarFrameStatus = (typeof AVATAR_FRAME_STATUSES)[number]

export const AVATAR_FRAME_VALIDITY_TYPES = ['PERMANENT', 'DAYS', 'FIXED_DATE'] as const
export type AvatarFrameValidityType = (typeof AVATAR_FRAME_VALIDITY_TYPES)[number]

export const USER_AVATAR_FRAME_STATUSES = ['ACTIVE', 'EXPIRED', 'REVOKED'] as const
export type UserAvatarFrameStatus = (typeof USER_AVATAR_FRAME_STATUSES)[number]

export const AVATAR_FRAME_SOURCE_TYPES = ['ACTIVITY', 'ADMIN_GRANT', 'REDEMPTION_CODE', 'MARKET', 'CREATOR', 'OFFICIAL'] as const
export type AvatarFrameSourceType = (typeof AVATAR_FRAME_SOURCE_TYPES)[number]

export const AVATAR_FRAME_MAX_FILE_SIZE = 2 * 1024 * 1024
export const AVATAR_FRAME_RECOMMENDED_SIZE = 512
export const AVATAR_FRAME_MIN_SIZE = 128
export const AVATAR_FRAME_MAX_SIZE = 2048

/** 定位参数边界：避免后台误操作把头像放大到不可见或推出画布。 */
export const AVATAR_FRAME_LIMITS = Object.freeze({
  avatarScale: { min: 0.3, max: 2 },
  avatarOffset: { min: -50, max: 50 },
  frameScale: { min: 0.5, max: 2 },
})

export type AvatarFramePlacement = Readonly<{
  avatarScale: number
  avatarOffsetX: number
  avatarOffsetY: number
  frameScale: number
}>

export type AvatarFramePublicInfo = AvatarFramePlacement & Readonly<{
  frameId: string
  name: string
  imageUrl: string
  /** Optional template-bound animation settings. Absent means legacy static rendering. */
  effects?: AvatarFrameEffectsConfig | null
}>

/**
 * 全站统一渲染：已知头像直径，算出头像框盒子。
 *
 * 定位参数的含义（与后台预览一致）：
 * - avatarScale：头像直径 / 头像框边长，1 表示头像正好等于框；
 * - avatarOffsetX/Y：头像中心相对框中心的偏移，单位是框边长的百分比；
 * - frameScale：头像框整体缩放。
 *
 * 反过来推：框边长 = 头像直径 / avatarScale * frameScale，
 * 框的左上角 = 头像中心 - (框中心 + 框边长 * 偏移百分比)。
 */
export function resolveAvatarFrameForAvatar(avatarSize: number, placement: AvatarFramePlacement) {
  const safeAvatar = Math.max(1, avatarSize)
  const normalized = normalizeAvatarFramePlacement(placement)
  const frameSize = (safeAvatar / normalized.avatarScale) * normalized.frameScale
  const frameLeft = safeAvatar / 2 - (frameSize / 2 + (frameSize * normalized.avatarOffsetX) / 100)
  const frameTop = safeAvatar / 2 - (frameSize / 2 + (frameSize * normalized.avatarOffsetY) / 100)
  return { avatarSize: safeAvatar, frameSize, frameLeft, frameTop }
}

/** Fit only the complete frame art in its centered slot without moving or shrinking the avatar. */
export function fitAvatarFrameLayerForAvatar(avatarSize: number, canvasSize: number, placement: AvatarFramePlacement) {
  const geometry = resolveAvatarFrameForAvatar(avatarSize, placement)
  const center = geometry.avatarSize / 2
  const canvas = Math.max(1, canvasSize)
  const left = center - canvas / 2
  const right = center + canvas / 2
  if (geometry.frameLeft >= left && geometry.frameTop >= left &&
    geometry.frameLeft + geometry.frameSize <= right && geometry.frameTop + geometry.frameSize <= right) return geometry

  // Keep the largest fitting artwork, then keep as much of each intended
  // proportional center offset as the remaining room on that axis allows.
  const frameSize = Math.min(geometry.frameSize, canvas)
  const scale = frameSize / geometry.frameSize
  const limit = (canvas - frameSize) / 2
  const fitStart = (start: number) => {
    const centerOffset = (start + geometry.frameSize / 2 - center) * scale
    return center - frameSize / 2 + Math.max(-limit, Math.min(limit, centerOffset))
  }
  return { ...geometry, frameSize, frameLeft: fitStart(geometry.frameLeft), frameTop: fitStart(geometry.frameTop) }
}

/** Fits both existing wear layers without changing their aspect, offset or common center anchor. */
export function fitAvatarFrameForAvatar(canvasSize: number, maximumAvatarSize: number, placement: AvatarFramePlacement) {
  const canvas = Math.max(1, canvasSize)
  const standard = resolveAvatarFrameForAvatar(1, placement)
  const halfExtent = Math.max(0.5,
    0.5 - standard.frameLeft, standard.frameLeft + standard.frameSize - 0.5,
    0.5 - standard.frameTop, standard.frameTop + standard.frameSize - 0.5)
  const avatarSize = Math.min(Math.max(1, maximumAvatarSize), canvas / (2 * halfExtent))
  const geometry = resolveAvatarFrameForAvatar(avatarSize, placement)
  const offset = (canvas - geometry.avatarSize) / 2
  return { ...geometry, avatarLeft: offset, avatarTop: offset,
    frameLeft: geometry.frameLeft + offset, frameTop: geometry.frameTop + offset }
}

/** 已知框边长的旧版编辑坐标，保留投稿工作台的原有几何。 */
export function resolveAvatarFramePreview(frameSize: number, placement: AvatarFramePlacement) {
  const safeFrame = Math.max(1, frameSize)
  const normalized = normalizeAvatarFramePlacement(placement)
  const avatarSize = safeFrame * normalized.avatarScale
  const avatarLeft = safeFrame / 2 + (safeFrame * normalized.avatarOffsetX) / 100 - avatarSize / 2
  const avatarTop = safeFrame / 2 + (safeFrame * normalized.avatarOffsetY) / 100 - avatarSize / 2
  return { avatarSize, avatarLeft, avatarTop }
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function normalizeAvatarFramePlacement(input: Partial<AvatarFramePlacement> | null | undefined): AvatarFramePlacement {
  return {
    avatarScale: clamp(Number(input?.avatarScale ?? 1), AVATAR_FRAME_LIMITS.avatarScale.min, AVATAR_FRAME_LIMITS.avatarScale.max),
    avatarOffsetX: clamp(Number(input?.avatarOffsetX ?? 0), AVATAR_FRAME_LIMITS.avatarOffset.min, AVATAR_FRAME_LIMITS.avatarOffset.max),
    avatarOffsetY: clamp(Number(input?.avatarOffsetY ?? 0), AVATAR_FRAME_LIMITS.avatarOffset.min, AVATAR_FRAME_LIMITS.avatarOffset.max),
    frameScale: clamp(Number(input?.frameScale ?? 1), AVATAR_FRAME_LIMITS.frameScale.min, AVATAR_FRAME_LIMITS.frameScale.max),
  }
}

/**
 * 计算获得记录的实际到期时间。全部以服务端时间 now 为基准：
 * - PERMANENT：null
 * - DAYS：获得时间 + N 天
 * - FIXED_DATE：配置的固定截止时间
 */
export function resolveAvatarFrameExpiry(input: {
  validityType: AvatarFrameValidityType
  validityDays?: number | null
  expiresAt?: Date | string | null
  from: Date
}): Date | null {
  if (input.validityType === 'PERMANENT') return null
  if (input.validityType === 'FIXED_DATE') {
    if (!input.expiresAt) return null
    const fixed = input.expiresAt instanceof Date ? input.expiresAt : new Date(input.expiresAt)
    return Number.isFinite(fixed.getTime()) ? fixed : null
  }
  const days = Number(input.validityDays)
  if (!Number.isFinite(days) || days <= 0) return null
  return new Date(input.from.getTime() + Math.round(days) * 24 * 60 * 60 * 1000)
}

/** 服务端时间决定的最终状态：客户端传入的状态一律忽略。 */
export function resolveUserAvatarFrameStatus(
  record: { status: UserAvatarFrameStatus; expiresAt?: Date | string | null },
  now: Date,
): UserAvatarFrameStatus {
  if (record.status === 'REVOKED') return 'REVOKED'
  if (!record.expiresAt) return record.status === 'EXPIRED' ? 'EXPIRED' : 'ACTIVE'
  const expiresAt = record.expiresAt instanceof Date ? record.expiresAt : new Date(record.expiresAt)
  if (!Number.isFinite(expiresAt.getTime())) return 'ACTIVE'
  return expiresAt.getTime() <= now.getTime() ? 'EXPIRED' : 'ACTIVE'
}

export function isUserAvatarFrameUsable(
  record: { status: UserAvatarFrameStatus; expiresAt?: Date | string | null },
  now: Date,
) {
  return resolveUserAvatarFrameStatus(record, now) === 'ACTIVE'
}

const remainingDayFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })

/** 剩余有效期文案；永久有效返回“永久有效”。 */
export function formatAvatarFrameRemaining(expiresAt: Date | string | null | undefined, now: Date) {
  if (!expiresAt) return '永久有效'
  const target = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
  if (!Number.isFinite(target.getTime())) return '永久有效'
  const diff = target.getTime() - now.getTime()
  if (diff <= 0) return '已过期'
  const days = Math.ceil(diff / (24 * 60 * 60 * 1000))
  if (days <= 1) return '不足 1 天'
  return `剩余 ${remainingDayFormatter.format(days)} 天`
}

export const AVATAR_FRAME_SOURCE_LABELS: Readonly<Record<AvatarFrameSourceType, string>> = Object.freeze({
  ACTIVITY: '活动奖励',
  ADMIN_GRANT: '后台发放',
  REDEMPTION_CODE: '兑换码兑换',
  MARKET: '跳蚤市场兑换',
  OFFICIAL: '官方头像框',
  CREATOR: '创作者本人作品',
})

export function isAvatarFrameValidityType(value: unknown): value is AvatarFrameValidityType {
  return typeof value === 'string' && (AVATAR_FRAME_VALIDITY_TYPES as readonly string[]).includes(value)
}

export function isAvatarFrameSourceType(value: unknown): value is AvatarFrameSourceType {
  return typeof value === 'string' && (AVATAR_FRAME_SOURCE_TYPES as readonly string[]).includes(value)
}
