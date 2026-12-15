import type { Prisma } from '@prisma/client'
import { getCosUrl, missingCosConfig } from '@/lib/tencent-cos'
import { isAvatarFrameEffectType, normalizeAvatarFrameEffects } from './avatar-frame-effects'

export function parseTemplateEffects(raw: unknown): Prisma.InputJsonObject | null | undefined {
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
  return JSON.parse(JSON.stringify(normalizeAvatarFrameEffects(raw)))
}
