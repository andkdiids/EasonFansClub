export type InlineMentionQuery = { start: number; end: number; query: string }

const QUERY_END = /[\s,，.。!?！？;；:：()[\]{}]/

// Positions are UTF-16 offsets, matching native textarea and ProseMirror text positions.
export function findInlineMention(
  text: string,
  caret: number,
  confirmed: ReadonlyArray<{ startIndex: number; endIndex: number }> = [],
): InlineMentionQuery | null {
  if (!Number.isInteger(caret) || caret < 0 || caret > text.length) return null
  const start = text.lastIndexOf('@', caret - 1)
  if (start < 0 || start >= caret) return null
  if (start > 0 && /[a-z\d_@]/i.test(text[start - 1])) return null
  if (confirmed.some((mention) => mention.startIndex <= start && start < mention.endIndex)) return null
  const query = text.slice(start + 1, caret)
  if (query.length > 50 || QUERY_END.test(query)) return null
  return { start, end: caret, query }
}

export function positionInlineMention(
  anchor: { left: number; right: number; top: number; bottom: number },
  viewport: { left: number; top: number; width: number; height: number },
) {
  const gap = 6
  const top = viewport.top + gap
  const bottom = viewport.top + viewport.height - gap
  const above = Math.max(0, anchor.top - gap - top)
  const below = Math.max(0, bottom - anchor.bottom - gap)
  const side = above >= 144 || above >= below ? 'above' : 'below'
  const maxHeight = Math.min(216, side === 'above' ? above : below)
  const width = Math.max(0, Math.min(anchor.right - anchor.left, viewport.width - gap * 2, 420))
  const left = Math.max(viewport.left + gap, Math.min(anchor.left, viewport.left + viewport.width - width - gap))
  return { side, maxHeight, width, left, edge: side === 'above' ? anchor.top - gap : anchor.bottom + gap }
}
