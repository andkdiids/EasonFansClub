import type { Prisma } from '@prisma/client'
import { getCosUrl, missingCosConfig } from '@/lib/tencent-cos'
import { isAvatarFrameEffectType, normalizeAvatarFrameEffects } from './avatar-frame-effects'
import { AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS, normalizeAvatarFramePngOverlays } from './avatar-frame-effects'
import { FRAME_EFFECT_PNG_KEY, verifyFrameEffectPngReceipt } from './avatar-frame-effect-png-receipt'

export function parseTemplateEffects(raw: unknown, options?: { owner: string; previous?: unknown }): Prisma.InputJsonObject | null | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || !('enabled' in raw) || typeof raw.enabled !== 'boolean' ||
    !('effects' in raw) || !Array.isArray(raw.effects) || raw.effects.length > 16) return null
  const types = new Set<string>()
  for (const layer of raw.effects) {
    if (!layer || !isAvatarFrameEffectType(layer.type) || types.has(layer.type)) return null
    types.add(layer.type)
    if (layer.assetUrl != null) {
      if (typeof layer.assetUrl !== 'string') return null
      const key = layer.assetUrl.match(/\/(avatar-frame-particles\/\d{4}-\d{2}\/[a-f0-9-]{36}\.png)$/)?.[1]
      if (!key || missingCosConfig().length || getCosUrl(key) !== layer.assetUrl) return null
    }
  }
  const previous = normalizeAvatarFrameEffects(options?.previous).pngOverlays
  if ('pngOverlays' in raw) {
    if (!options || !Array.isArray(raw.pngOverlays) || raw.pngOverlays.length > AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS) return null
    const overlays = normalizeAvatarFramePngOverlays(raw.pngOverlays)
    if (overlays.length !== raw.pngOverlays.length) return null
    for (const [i, layer] of overlays.entries()) {
      const input = raw.pngOverlays[i]
      const key = new URL(layer.assetUrl).pathname.slice(1)
      if (!FRAME_EFFECT_PNG_KEY.test(key)) return null
      const known = previous?.some(prior => prior.assetUrl === layer.assetUrl &&
        prior.sourceWidth === layer.sourceWidth && prior.sourceHeight === layer.sourceHeight)
      if (!known && (process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD !== '1' || missingCosConfig().length ||
          getCosUrl(key) !== layer.assetUrl || !verifyFrameEffectPngReceipt(input.uploadReceipt, {
            owner: options.owner, key, width: layer.sourceWidth, height: layer.sourceHeight,
          }))) return null
    }
  }
  return JSON.parse(JSON.stringify(normalizeAvatarFrameEffects(
    !('pngOverlays' in raw) && previous !== undefined ? { ...raw, pngOverlays: previous } : raw,
  )))
}
