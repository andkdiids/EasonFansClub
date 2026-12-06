export const historicalStickerSelect = { url: true, pack: { select: { assetsDisabled: true } } } as const

export type HistoricalSticker = { url: string; pack: { assetsDisabled: boolean } }

export function historicalStickerUrl(sticker: HistoricalSticker | null | undefined): string | null {
  return sticker && !sticker.pack.assetsDisabled ? sticker.url : null
}
