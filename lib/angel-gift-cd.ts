export const cdTiers = ['white', 'blue', 'purple', 'gold'] as const
export type CdTier = typeof cdTiers[number]
export const cdTierLabel: Record<CdTier, string> = { white: '普通', blue: '稀有', purple: '史诗', gold: '传说' }
export const cdTierColor: Record<CdTier, string> = { white: '#f8e9d6', blue: '#83d5ff', purple: '#ca9dff', gold: '#ffd17d' }

export type CdShelfTheme = {
  material: 'walnut' | 'cherry' | 'ebonized'
  label: string
  background: string
  backgroundImage: string
  light: string
  accent: string
  brightness: number
  coverSize: number
  density: number
  idleInterval: number
  dust: boolean
  particles: boolean
  mysteryCover: string
  flipMs: number
  extractMs: number
  chargeMs: number
  openMs: number
  launchMs: number
  settleMs: number
  goldHoldMs: number
  spin: number
  meteor: boolean
  galaxy: boolean
  sound: boolean
  tiers: Record<CdTier, { color: string; intensity: number; extraMs: number }>
}
export type CdSleeve = { rarity: CdTier; background: string; spine: string; album: string; song: string; order: number }
export type CdVisualConfig = { theme: CdShelfTheme; sleeves: Record<string, CdSleeve> }
export type CdPrize = {
  playbackPrizeId?: string
  audioAvailable?: boolean
  id: string
  title: string
  type: string
  quantity?: number
  rewardAmount?: number | null
  image?: string | null
  badgeId?: string | null
  motion?: boolean
  serial?: string | null
  series?: string | null
  description?: string | null
  probability?: number | null
  owned?: boolean | null
  sleeve?: CdSleeve
  rarity?: CdTier
  isHiddenBadge?: boolean
}
export function isHiddenCdBadge(prize: CdPrize) {
  return prize.type === 'BADGE' && prize.isHiddenBadge === true
}
export function cdPrizeTierLabel(prize: CdPrize) {
  return isHiddenCdBadge(prize) ? '隐藏款' : cdTierLabel[prize.rarity ?? 'white']
}
export function cdRevealStyle(draw: readonly CdPrize[] | null | undefined): { hidden: boolean; tier: CdTier } {
  const hidden = draw?.some(isHiddenCdBadge) ?? false
  return { hidden, tier: hidden ? 'gold' : cdHighestTier(draw ?? []) }
}
export const DEFAULT_CD_SLEEVE: CdSleeve = { rarity: 'white', background: '', spine: '', album: '', song: '', order: 0 }
export const DEFAULT_CD_THEME: CdShelfTheme = {
  material: 'walnut', label: '', background: '#241819', backgroundImage: '', light: '#ffc288', accent: '#e8b276', brightness: 1,
  coverSize: 1, density: 5, idleInterval: 3600, dust: true, particles: true, mysteryCover: '',
  flipMs: 800, extractMs: 700, chargeMs: 700, openMs: 700, launchMs: 800, settleMs: 300, goldHoldMs: 870,
  spin: 1, meteor: true, galaxy: true, sound: true,
  tiers: {
    white: { color: cdTierColor.white, intensity: .55, extraMs: 0 },
    blue: { color: cdTierColor.blue, intensity: .74, extraMs: 0 },
    purple: { color: cdTierColor.purple, intensity: .9, extraMs: 100 },
    gold: { color: cdTierColor.gold, intensity: 1, extraMs: 200 },
  },
}
const color = /^#[0-9a-f]{6}$/i
function imagePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u0020"'\\()<>]/.test(value)) return false
  if (value === '') return true
  if (/^\/(?!\/)/.test(value)) return true
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password } catch { return false }
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const hex = (value: unknown): value is string => typeof value === 'string' && color.test(value)
const stringOf = (max: number) => (value: unknown): value is string => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)
const num = (min: number, max: number, int = false) => (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!int || Number.isInteger(value))
const bool = (value: unknown): value is boolean => typeof value === 'boolean'
export function isCdTier(value: unknown): value is CdTier { return cdTiers.some((tier) => value === tier) }
function readField<T>(record: Record<string, unknown>, key: string, check: (v: unknown) => v is T, fallback: T): T {
  if (!(key in record)) return fallback
  const value = record[key]
  if (!check(value)) throw new Error(`CD 视觉配置「${key}」不正确。`)
  return value
}
// Visual changes never share a write path with weights, cost, stock or switches.
export function parseCdVisual(input: unknown): CdVisualConfig {
  if (input === null || input === undefined) return { theme: DEFAULT_CD_THEME, sleeves: {} }
  if (!object(input) || (input.theme !== undefined && !object(input.theme)) || (input.sleeves !== undefined && !object(input.sleeves))) throw new Error('CD 视觉配置格式不正确。')
  const raw = input.theme ?? {}
  const d = DEFAULT_CD_THEME
  const theme: CdShelfTheme = {
    material: readField(raw, 'material', (v): v is CdShelfTheme['material'] => v === 'walnut' || v === 'cherry' || v === 'ebonized', d.material),
    label: readField(raw, 'label', stringOf(48), d.label),
    background: readField(raw, 'background', hex, d.background),
    backgroundImage: readField(raw, 'backgroundImage', imagePath, d.backgroundImage),
    light: readField(raw, 'light', hex, d.light),
    accent: readField(raw, 'accent', hex, d.accent),
    brightness: readField(raw, 'brightness', num(.25, 1.5), d.brightness),
    coverSize: readField(raw, 'coverSize', num(.75, 1.2), d.coverSize),
    density: readField(raw, 'density', num(3, 7, true), d.density),
    idleInterval: readField(raw, 'idleInterval', num(2200, 15000, true), d.idleInterval),
    dust: readField(raw, 'dust', bool, d.dust),
    particles: readField(raw, 'particles', bool, d.particles),
    mysteryCover: readField(raw, 'mysteryCover', imagePath, d.mysteryCover),
    flipMs: readField(raw, 'flipMs', num(320, 1400, true), d.flipMs),
    extractMs: readField(raw, 'extractMs', num(360, 1200, true), d.extractMs),
    chargeMs: readField(raw, 'chargeMs', num(400, 1100, true), d.chargeMs),
    openMs: readField(raw, 'openMs', num(360, 1200, true), d.openMs),
    launchMs: readField(raw, 'launchMs', num(430, 1200, true), d.launchMs),
    settleMs: readField(raw, 'settleMs', num(180, 600, true), d.settleMs),
    goldHoldMs: readField(raw, 'goldHoldMs', num(350, 1250, true), d.goldHoldMs),
    spin: readField(raw, 'spin', num(.25, 2), d.spin),
    meteor: readField(raw, 'meteor', bool, d.meteor),
    galaxy: readField(raw, 'galaxy', bool, d.galaxy),
    sound: readField(raw, 'sound', bool, d.sound),
    tiers: { ...d.tiers },
  }
  if (raw.tiers !== undefined && !object(raw.tiers)) throw new Error('CD 稀有度设置不正确。')
  for (const tier of cdTiers) {
    const entry = (raw.tiers ?? {})[tier]
    if (entry === undefined) continue
    if (!object(entry)) throw new Error('CD 稀有度设置不正确。')
    theme.tiers[tier] = {
      color: readField(entry, 'color', hex, d.tiers[tier].color),
      intensity: readField(entry, 'intensity', num(.15, 1), d.tiers[tier].intensity),
      extraMs: readField(entry, 'extraMs', num(0, 400, true), d.tiers[tier].extraMs),
    }
  }
  const entries = Object.entries(input.sleeves ?? {})
  if (entries.length > 1000) throw new Error('CD 封面配置不能超过 1000 条。')
  const sleeves: Record<string, CdSleeve> = {}
  for (const [id, row] of entries) {
    if (!/^[a-zA-Z0-9-]{1,191}$/.test(id) || !object(row)) throw new Error('CD 奖品标识不正确。')
    sleeves[id] = {
      rarity: readField(row, 'rarity', isCdTier, 'white'),
      background: readField(row, 'background', (v): v is string => v === '' || hex(v) || imagePath(v), ''),
      spine: readField(row, 'spine', stringOf(80), ''),
      album: readField(row, 'album', stringOf(100), ''),
      song: readField(row, 'song', stringOf(100), ''),
      order: readField(row, 'order', num(-10000, 10000, true), 0),
    }
  }
  return { theme, sleeves }
}
export function readCdVisual(value: unknown): CdVisualConfig {
  try { return parseCdVisual(value) } catch { return parseCdVisual(null) }
}
export function cdHighestTier(prizes: readonly CdPrize[]): CdTier {
  return cdTiers[prizes.reduce((max, prize) => Math.max(max, cdTiers.indexOf(prize.rarity ?? 'white')), 0)]
}
export function sortCdPrizes(prizes: readonly CdPrize[]): CdPrize[] {
  return [...prizes].sort((a, b) => (a.sleeve?.order ?? 0) - (b.sleeve?.order ?? 0))
}
export function isVisibleCdPrize(row: { isHidden?: boolean; enabled?: boolean; weight?: number; type: string; badge?: { locked?: boolean; visibility?: string } | null }): boolean {
  return !row.isHidden && row.enabled !== false && (row.weight === undefined || row.weight > 0) &&
    (row.type !== 'BADGE' || !!row.badge && !row.badge.locked && (!row.badge.visibility || row.badge.visibility === 'PUBLIC'))
}
export function cdTiming(theme: CdShelfTheme, tier: CdTier) {
  const flip = theme.flipMs / 1000
  const extraction = flip + theme.extractMs / 1000
  const warm = extraction + theme.chargeMs / 1000
  const reveal = warm + (tier === 'gold' ? theme.goldHoldMs / 1000 : 0)
  // Give the colored seam its own perceptible interval before the physical
  // hinge opens, even when a device only renders every few hundred ms.
  const open = reveal + .28
  const disc = open + theme.openMs / 1000
  const launch = disc + theme.launchMs / 1000
  return { flip, extraction, warm, reveal, open, disc, launch, end: launch + (theme.settleMs + theme.tiers[tier].extraMs) / 1000 }
}
