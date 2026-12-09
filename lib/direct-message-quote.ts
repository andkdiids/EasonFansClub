const QUOTE_KIND = 'DIRECT_REPLY'

export type DirectQuoteView =
  | { available: true; targetMessageId: string; senderId: string; summary: string }
  | { available: false }

export const unavailableDirectQuote: DirectQuoteView = { available: false }

export function directMessageReferenceId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,190}$/.test(value) ? value : null
}

export function directQuoteMetadata(targetMessageId: string) {
  return { kind: QUOTE_KIND, version: 1, targetMessageId }
}

export function directQuoteTarget(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object') return null
  const item = metadata as Record<string, unknown>
  return item.kind === QUOTE_KIND && item.version === 1 ? directMessageReferenceId(item.targetMessageId) : null
}

export function summarizeDirectQuote(type: string | null | undefined, content: string): string | null {
  switch (type || 'TEXT') {
    case 'STICKER': return '[表情包]'
    case 'EMOJI': return '[表情]'
    case 'IMAGE': return '[图片]'
    case 'VIDEO': return '[视频]'
    case 'AUDIO': return '[音频]'
    case 'POST_SHARE': return '[帖子分享]'
    case 'MATERIAL_SHARE': return '[物料分享]'
    case 'TEXT': {
      const compact = content.replace(/https?:\/\/[^\s]+/gi, '[链接]').replace(/\s+/gu, ' ').trim()
      const characters = Array.from(compact)
      return characters.length > 88 ? characters.slice(0, 88).join('') + '…' : compact || null
    }
    default: return null
  }
}
