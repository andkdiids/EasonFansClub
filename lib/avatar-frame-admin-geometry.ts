import { AVATAR_FRAME_LIMITS, normalizeAvatarFramePlacement, resolveAvatarFrameForAvatar, type AvatarFramePlacement } from './avatar-frame'

/** Editor coordinates: offsets as percentages of the fixed avatar diameter. */
export type AdminFrameGeometry = Readonly<{ scale: number; x: number; y: number }>

const limits = AVATAR_FRAME_LIMITS
export const ADMIN_FRAME_SCALE = {
  min: limits.frameScale.min / limits.avatarScale.max,
  max: limits.frameScale.max / limits.avatarScale.min,
} as const

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

export function readAdminFrameGeometry(placement: AvatarFramePlacement): AdminFrameGeometry {
  const old = normalizeAvatarFramePlacement(placement)
  const scale = old.frameScale / old.avatarScale
  return { scale, x: -old.avatarOffsetX * scale || 0, y: -old.avatarOffsetY * scale || 0 }
}

export function adminFrameOffsetLimit(scale: number) {
  return scale * limits.avatarOffset.max
}

export function constrainAdminFrameGeometry(
  geometry: AdminFrameGeometry,
  fallback: AdminFrameGeometry = { scale: 1, x: 0, y: 0 },
): AdminFrameGeometry {
  const scale = within(Number.isFinite(geometry.scale) ? geometry.scale : fallback.scale, ADMIN_FRAME_SCALE.min, ADMIN_FRAME_SCALE.max)
  const offset = adminFrameOffsetLimit(scale)
  return {
    scale,
    x: within(Number.isFinite(geometry.x) ? geometry.x : fallback.x, -offset, offset),
    y: within(Number.isFinite(geometry.y) ? geometry.y : fallback.y, -offset, offset),
  }
}

/**
 * Encode the editor transform in the existing public payload. The existing
 * Web and App renderer continues to interpret the fields exactly as before.
 * Keep untouched values bit-for-bit, including the two independent scales.
 */
export function writeAdminFrameGeometry(geometry: AdminFrameGeometry, original: AvatarFramePlacement): AvatarFramePlacement {
  const old = normalizeAvatarFramePlacement(original)
  const prior = readAdminFrameGeometry(old)
  const next = constrainAdminFrameGeometry(geometry, prior)
  if (next.scale === prior.scale && next.x === prior.x && next.y === prior.y) return old
  const avatarScale = next.scale === prior.scale
    ? old.avatarScale
    : within(old.avatarScale,
      Math.max(limits.avatarScale.min, limits.frameScale.min / next.scale),
      Math.min(limits.avatarScale.max, limits.frameScale.max / next.scale))
  return normalizeAvatarFramePlacement({
    avatarScale,
    frameScale: next.scale === prior.scale ? old.frameScale : next.scale * avatarScale,
    avatarOffsetX: next.scale === prior.scale && next.x === prior.x ? old.avatarOffsetX : -next.x / next.scale || 0,
    avatarOffsetY: next.scale === prior.scale && next.y === prior.y ? old.avatarOffsetY : -next.y / next.scale || 0,
  })
}

export function previewAdminFrame(diameter: number, geometry: AdminFrameGeometry, original: AvatarFramePlacement) {
  return resolveAvatarFrameForAvatar(diameter, writeAdminFrameGeometry(geometry, original))
}
