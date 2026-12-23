import type { EffectPngAlphaBounds, EffectPngGeometry } from './avatar-frame-effect-png-geometry'

/**
 * Shared, server-safe dynamic avatar-frame effect contracts.
 *
 * The configuration is intentionally attached to a frame template. Rendering
 * remains a pure client concern, so an effect can never grant points, alter a
 * frame's placement, or change ownership. All values are bounded before they
 * reach the renderer; administrators can still use the same shape in API
 * validation and database JSON columns.
 */

export const AVATAR_FRAME_EFFECT_TYPES = [
  'COIN_RISE',
  'STAR_TWINKLE',
  'LIGHT_ORBIT',
  'METAL_SWEEP',
  'DIAMOND_SHINE',
  'BREATHING_GLOW',
  'SNOWFALL',
  'PETAL_FALL',
  'FLOATING_NOTES',
  'RISING_HEARTS',
  'FIREFLY_GLOW',
  'FLAME_ORBIT',
  'ENERGY_PULSE',
  'WATER_RIPPLE',
  'AURORA_FLOW',
  'RIBBON_FALL',
] as const

export type AvatarFrameEffectType = (typeof AVATAR_FRAME_EFFECT_TYPES)[number]
export type AvatarFrameEffectLayer = 'BACK' | 'FRONT'
export type AvatarFrameEffectsMode = 'full' | 'reduced' | 'off'
export type AvatarFrameEffectScene = 'profile' | 'header' | 'detail' | 'feed' | 'comments' | 'list' | 'preview'

export type AvatarFrameEffectConfig = Readonly<{
  id?: string
  type: AvatarFrameEffectType
  enabled?: boolean
  layer?: AvatarFrameEffectLayer
  color?: string
  secondaryColor?: string
  speed?: number
  duration?: number
  count?: number
  spawnRate?: number
  size?: number
  sizeMin?: number
  sizeMax?: number
  opacity?: number
  glow?: number
  glowRadius?: number
  length?: number
  width?: number
  spawn?: 'both' | 'left' | 'right' | 'bottom'
  starShape?: 'mixed' | 'star' | 'cross' | 'dot'
  offsetX?: number
  offsetY?: number
  distance?: number
  rotation?: number
  direction?: 1 | -1
  interval?: number
  assetUrl?: string | null
}>

export type AvatarFrameEffectsConfig = Readonly<{
  enabled: boolean
  effects: readonly AvatarFrameEffectConfig[]
  pngOverlays?: readonly AvatarFrameEffectPngOverlay[]
  version?: number
}>

export type AvatarFrameEffectPngOverlay = EffectPngGeometry & Readonly<{
  id: string
  assetUrl: string
  /** Editor-only proof. The shared normalizer never persists or returns it. */
  uploadReceipt?: string
  alphaBounds?: EffectPngAlphaBounds
  enabled: boolean
  layer: AvatarFrameEffectLayer
  motion?: Readonly<{
    type: AvatarFrameEffectType
    duration: number
    speed: number
    distance: number
    rotation: number
    direction: 1 | -1
  }>
}>

// Reuses only the movement keyframes, not the old built-in artwork or mask.
export const AVATAR_FRAME_EFFECT_PNG_MOTION: Readonly<Record<AvatarFrameEffectType, string>> = {
  COIN_RISE: 'fx-coin', STAR_TWINKLE: 'fx-star', LIGHT_ORBIT: 'fx-turn', METAL_SWEEP: 'fx-sweep',
  DIAMOND_SHINE: 'fx-diamond', BREATHING_GLOW: 'fx-breathe', SNOWFALL: 'fx-snow',
  PETAL_FALL: 'fx-petal', FLOATING_NOTES: 'fx-notes', RISING_HEARTS: 'fx-heart',
  FIREFLY_GLOW: 'fx-firefly', FLAME_ORBIT: 'fx-flame', ENERGY_PULSE: 'fx-pulse',
  WATER_RIPPLE: 'fx-ripple', AURORA_FLOW: 'fx-turn', RIBBON_FALL: 'fx-ribbon',
}

const hexColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const urlPattern = /^https:\/\/[a-z0-9-]+\.cos\.[a-z0-9-]+\.myqcloud\.com\/avatar-frame-particles\/\d{4}-\d{2}\/[a-f0-9-]{36}\.png$/i
const pngOverlayAssetPattern = /^https:\/\/[a-z0-9-]+\.cos\.[a-z0-9-]+\.myqcloud\.com\/avatar-frame-effect-png\/\d{4}-\d{2}\/[a-f0-9-]{36}\.png$/i

export const AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS = 8

export const DEFAULT_AVATAR_FRAME_EFFECTS: AvatarFrameEffectsConfig = Object.freeze({
  enabled: false,
  version: 1,
  effects: [],
})

export const AVATAR_FRAME_EFFECT_LABELS: Readonly<Record<AvatarFrameEffectType, string>> = Object.freeze({
  COIN_RISE: '金币升腾',
  STAR_TWINKLE: '星光闪烁',
  LIGHT_ORBIT: '流光环绕',
  METAL_SWEEP: '金属扫光',
  DIAMOND_SHINE: '钻石闪耀',
  BREATHING_GLOW: '呼吸光效',
  SNOWFALL: '飘雪效果',
  PETAL_FALL: '花瓣飘落',
  FLOATING_NOTES: '音符漂浮',
  RISING_HEARTS: '爱心升腾',
  FIREFLY_GLOW: '萤火微光',
  FLAME_ORBIT: '火焰环绕',
  ENERGY_PULSE: '能量脉冲',
  WATER_RIPPLE: '水波涟漪',
  AURORA_FLOW: '极光流动',
  RIBBON_FALL: '彩带飘落',
})

export function isAvatarFrameEffectType(value: unknown): value is AvatarFrameEffectType {
  return typeof value === 'string' && (AVATAR_FRAME_EFFECT_TYPES as readonly string[]).includes(value)
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  if (typeof value !== 'number' && typeof value !== 'string') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

function safeColor(value: unknown, fallback: string) {
  return typeof value === 'string' && hexColor.test(value) ? value : fallback
}

function safeAsset(value: unknown) {
  if (typeof value !== 'string' || value.length > 512 || !urlPattern.test(value)) return null
  return value
}

export function normalizeAvatarFramePngOverlays(input: unknown): AvatarFrameEffectPngOverlay[] {
  if (!Array.isArray(input)) return []
  const ids = new Set<string>()
  return input.slice(0, AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS).flatMap((raw): AvatarFrameEffectPngOverlay[] => {
    if (!raw || typeof raw !== 'object') return []
    const value = raw as Record<string, unknown>
    const { id, assetUrl, sourceWidth, sourceHeight } = value
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || ids.has(id) ||
        typeof assetUrl !== 'string' || assetUrl.length > 512 || !pngOverlayAssetPattern.test(assetUrl) ||
        typeof sourceWidth !== 'number' || !Number.isInteger(sourceWidth) || sourceWidth < 1 || sourceWidth > 0x7fffffff ||
        typeof sourceHeight !== 'number' || !Number.isInteger(sourceHeight) || sourceHeight < 1 || sourceHeight > 0x7fffffff) return []
    ids.add(id)
    const b = value.alphaBounds as Record<string, unknown> | null | undefined
    const alphaBounds = b && typeof b.left === 'number' && typeof b.top === 'number' &&
      typeof b.width === 'number' && typeof b.height === 'number' &&
      [b.left, b.top, b.width, b.height].every(Number.isSafeInteger) && b.left >= 0 && b.top >= 0 &&
      b.width > 0 && b.height > 0 && b.left + b.width <= sourceWidth && b.top + b.height <= sourceHeight
      ? { left: b.left, top: b.top, width: b.width, height: b.height } : undefined
    const m = value.motion as Record<string, unknown> | null | undefined
    const motion = m && isAvatarFrameEffectType(m.type) ? {
      type: m.type, duration: clamp(m.duration, .4, 20, 4), speed: clamp(m.speed, .2, 4, 1),
      distance: clamp(m.distance, .1, 2, 1), rotation: clamp(m.rotation, -720, 720, 0),
      direction: m.direction === -1 ? -1 as const : 1 as const,
    } : undefined
    return [{
      id, assetUrl, sourceWidth, sourceHeight,
      enabled: value.enabled !== false,
      layer: value.layer === 'BACK' ? 'BACK' : 'FRONT',
      offsetX: clamp(value.offsetX, -100, 100, 0),
      offsetY: clamp(value.offsetY, -100, 100, 0),
      scale: clamp(value.scale, 0.05, 2, 1),
      angle: clamp(value.angle, -360, 360, 0),
      opacity: clamp(value.opacity, 0, 1, 1),
      ...(alphaBounds ? { alphaBounds } : {}),
      ...(motion ? { motion } : {}),
    }]
  })
}

/** Normalize untrusted JSON without throwing or allowing arbitrary CSS values. */
export function normalizeAvatarFrameEffects(input: unknown): AvatarFrameEffectsConfig {
  if (!input || typeof input !== 'object') return DEFAULT_AVATAR_FRAME_EFFECTS
  const source = input as { enabled?: unknown; version?: unknown; effects?: unknown; pngOverlays?: unknown }
  if (!Array.isArray(source.effects)) return { enabled: source.enabled === true, version: 1, effects: [] }
  const effects = source.effects.slice(0, 16).flatMap((raw): AvatarFrameEffectConfig[] => {
    if (!raw || typeof raw !== 'object') return []
    const item = raw as Record<string, unknown>
    if (!isAvatarFrameEffectType(item.type)) return []
    return [{
      id: typeof item.id === 'string' && item.id.length <= 64 ? item.id : undefined,
      type: item.type,
      enabled: item.enabled !== false,
      layer: item.layer === 'BACK' ? 'BACK' : 'FRONT',
      color: safeColor(item.color, '#f4c95d'),
      secondaryColor: safeColor(item.secondaryColor, '#fff1ad'),
      speed: clamp(item.speed, 0.2, 4, 1),
      duration: clamp(item.duration, 0.4, 20, 4),
      count: Math.round(clamp(item.count, 1, 24, 8)),
      spawnRate: clamp(item.spawnRate, 0.1, 8, 1),
      size: clamp(item.size, 0.2, 2, 1),
      sizeMin: clamp(item.sizeMin, 0.2, 2, 0.7),
      sizeMax: clamp(item.sizeMax, 0.2, 2.5, 1.2),
      opacity: clamp(item.opacity, 0.05, 1, 0.8),
      glow: clamp(item.glow, 0, 2, 0.8),
      glowRadius: clamp(item.glowRadius, 0, 24, 6),
      length: clamp(item.length, 0.1, 2, 1),
      width: clamp(item.width, 0.1, 2, 1),
      spawn: item.spawn === 'left' || item.spawn === 'right' || item.spawn === 'bottom' ? item.spawn : 'both',
      starShape: item.starShape === 'star' || item.starShape === 'cross' || item.starShape === 'dot' ? item.starShape : 'mixed',
      offsetX: clamp(item.offsetX, -50, 50, 0),
      offsetY: clamp(item.offsetY, -50, 50, 0),
      distance: clamp(item.distance, 0.1, 2, 1),
      rotation: clamp(item.rotation, -720, 720, 0),
      direction: item.direction === -1 ? -1 : 1,
      interval: clamp(item.interval, 0.1, 10, 1),
      assetUrl: safeAsset(item.assetUrl),
    }]
  })
  return {
    enabled: source.enabled === true,
    version: Math.max(1, Math.round(clamp(source.version, 1, 99, 1))),
    effects,
    ...(source.pngOverlays === undefined ? {} : { pngOverlays: normalizeAvatarFramePngOverlays(source.pngOverlays) }),
  }
}

export function getAvatarFrameEffectBudget(scene: AvatarFrameEffectScene = 'profile', mode: AvatarFrameEffectsMode = 'full') {
  if (mode === 'off') return 0
  if (scene === 'list') return 1
  if (scene === 'comments' || scene === 'feed') return 2
  return mode === 'reduced' ? 3 : 16
}

const preferenceKey = 'ecfc-avatar-frame-effects'
let temporaryMode: AvatarFrameEffectsMode | undefined

export function readAvatarFrameEffectsPreference(): AvatarFrameEffectsMode {
  if (typeof window === 'undefined') return 'full'
  if (temporaryMode) return temporaryMode
  try {
    const value = window.localStorage.getItem(preferenceKey)
    if (value === 'off' || value === 'reduced' || value === 'full') return value
  } catch { /* Browsers may disable storage. */ }
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full'
}

export function subscribeAvatarFrameEffectsPreference(listener: () => void) {
  const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  media?.addEventListener?.('change', listener)
  window.addEventListener(preferenceKey, listener)
  window.addEventListener('storage', listener)
  return () => {
    media?.removeEventListener?.('change', listener)
    window.removeEventListener(preferenceKey, listener)
    window.removeEventListener('storage', listener)
  }
}

export function writeAvatarFrameEffectsPreference(mode: AvatarFrameEffectsMode) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(preferenceKey, mode)
    temporaryMode = undefined
  } catch { temporaryMode = mode }
  window.dispatchEvent(new Event(preferenceKey))
}
