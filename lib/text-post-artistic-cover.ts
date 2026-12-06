export type TextCoverLayout = 'center' | 'left' | 'offset' | 'vertical'
type FrozenCover = readonly [id: string, family: string, paper: string, ink: string, layout: TextCoverLayout]

// Allocation contract: the V1 slots below are permanent. A future collection must
// use a separately assigned epoch; do not reorder, remove, insert or rehash V1 slots.
export const TEXT_COVER_V1 = [
  ["willow-reeds", "botanical", "#e8e9dd", "#27392e", "vertical"],
  ["linen-fold", "paper", "#e9e2dd", "#42342f", "left"],
  ["silt-rings", "ink", "#e4e4e2", "#353d3a", "center"],
  ["lunar-orbit", "geometric", "#dfe5ee", "#273346", "offset"],
  ["red-spine", "binding", "#eadfdc", "#493137", "left"],
  ["silver-fern", "botanical", "#dce5e1", "#29433e", "vertical"],
  ["blue-tide", "light", "#e1ebee", "#293b47", "center"],
  ["charcoal-verse", "dark", "#282b30", "#f2eee9", "left"],
  ["torn-index", "paper", "#e9e6dc", "#3d392d", "offset"],
  ["violet-shadow", "light", "#e7e2ea", "#463647", "center"],
  ["pine-bough", "botanical", "#e5e9e1", "#263f38", "vertical"],
  ["stone-window", "geometric", "#dedfda", "#36372e", "center"],
  ["rose-registration", "print", "#ece0e2", "#4b333d", "left"],
  ["shoji-shadow", "light", "#ebe7e0", "#3f372f", "offset"],
  ["deep-orchard", "dark", "#263b34", "#ecede3", "vertical"],
  ["river-map", "line", "#e0e7e2", "#2f443e", "left"],
  ["linen-ribbon", "binding", "#e4e0eb", "#403b56", "offset"],
  ["birch-edge", "botanical", "#e7e5dc", "#3d3e35", "left"],
  ["folded-horizon", "geometric", "#e1e4eb", "#2d394f", "center"],
  ["ink-pebble", "ink", "#e5e6e9", "#353744", "offset"],
  ["winter-stems", "botanical", "#e7e5e7", "#443a45", "vertical"],
  ["film-gate", "print", "#e4e2df", "#403e42", "left"],
  ["mist-over-water", "light", "#dce8e7", "#2a423f", "center"],
  ["slate-broadsheet", "dark", "#293441", "#f0ebdf", "left"],
  ["bracket-study", "line", "#e7e3dd", "#42362e", "offset"],
  ["paper-cut-moon", "paper", "#e9e6ee", "#412f45", "center"],
  ["shell-contours", "line", "#e6e5dc", "#3b4138", "left"],
  ["garden-lattice", "geometric", "#e2e9e2", "#324438", "vertical"],
  ["blind-emboss", "binding", "#e9e4e1", "#3f3634", "center"],
  ["woodblock-dusk", "print", "#e8dfdc", "#4d373e", "offset"],
] as const satisfies readonly FrozenCover[]

export function textCoverForPost(postId: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < postId.length; index++) {
    hash = Math.imul(hash ^ postId.charCodeAt(index), 0x01000193)
  }
  // Avalanche the sequential suffix used by some historical identifiers.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  return TEXT_COVER_V1[((hash ^ (hash >>> 16)) >>> 0) % 30]
}

const coverDate = new Intl.DateTimeFormat('en-US', {
  calendar: 'gregory', numberingSystem: 'latn', timeZone: 'Asia/Shanghai',
  year: 'numeric', month: '2-digit', day: '2-digit',
})

export function formatTextCoverDate(publishedAt: string | Date | null | undefined): string | null {
  if (!publishedAt) return null
  const date = publishedAt instanceof Date ? publishedAt : new Date(publishedAt)
  if (!Number.isFinite(date.getTime())) return null
  const fields = coverDate.formatToParts(date)
  return ['year', 'month', 'day'].map((key) => fields.find((part) => part.type === key)?.value).join('.')
}

export function textCoverTitleLayout(title: string, preferred: TextCoverLayout) {
  const characters = Array.from(title)
  const width = characters.reduce((sum, char) => sum + (/^[\x20-\x7e]$/.test(char) ? 0.62 : 1), 0)
  const vertical = preferred === 'vertical' && width >= 3 && width <= 16
    && /^(?:\p{Script=Han}|[\u3000-\u303f\uff00-\uff0f\uff1a-\uff20\s])+$/u.test(title)
    && /\p{Script=Han}/u.test(title)
  return {
    layout: vertical ? 'vertical' : preferred === 'vertical' ? 'left' : preferred,
    scale: width <= 8 ? 'display' : width <= 23 ? 'medium' : width <= 46 ? 'body' : 'dense',
  } as const
}
// Rich-text images and legacy inline media may not have an attachment row.
export function hasEmbeddedTextCoverMedia(content: string, richContent: unknown): boolean {
  if (/<(?:img|video|picture)\b/i.test(content)) return true
  const pending: unknown[] = [richContent]
  let visited = 0
  while (pending.length > 0) {
    // Treat malformed, unreasonably large documents conservatively as media posts.
    if (++visited > 10_000) return true
    const value = pending.pop()
    if (!value || typeof value !== 'object') continue
    const node = value as { type?: unknown; content?: unknown }
    if (node.type === 'image' || node.type === 'video') return true
    if (Array.isArray(node.content)) for (const child of node.content) pending.push(child)
  }
  return false
}
