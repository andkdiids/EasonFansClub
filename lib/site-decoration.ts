export const decorationSlots = [
  'desktop-topbar', 'desktop-logo', 'desktop-sidebar', 'desktop-quick-links', 'mobile-topbar', 'mobile-logo',
  'mobile-bottom-nav', 'ecenter', 'friend-dock', 'back-to-top', 'home', 'background',
  'card-corner', 'dialog-corner', 'loading', 'effect',
] as const
export const decorationDensities = ['LIGHT', 'STANDARD', 'RICH'] as const
export const decorationAnimations = ['NONE', 'TWINKLE', 'SWAY', 'SNOW'] as const
export const decorationLayers = ['BACK', 'EDGE', 'FRONT'] as const
export const decorationDevices = ['DESKTOP', 'MOBILE'] as const
export const decorationSchemes = ['DAY', 'MIDNIGHT'] as const
export const decorationCategories = ['SNOW', 'LIGHTS', 'NAV', 'OTHER'] as const

export type DecorationSlot = typeof decorationSlots[number]
export type DecorationDensity = typeof decorationDensities[number]

export const builtinDecorationAssets = {
  'christmas-pine': '/decorations/christmas/pine.svg',
  'christmas-holly': '/decorations/christmas/holly.svg',
  'christmas-lights': '/decorations/christmas/lights.svg',
  'christmas-ornament': '/decorations/christmas/ornament.svg',
  'christmas-cap': '/decorations/christmas/cap.svg',
  'christmas-snow-edge': '/decorations/christmas/snow-edge.svg',
  'christmas-gifts': '/decorations/christmas/gifts.svg',
  'christmas-bell': '/decorations/christmas/bell.svg',
  'christmas-tree': '/decorations/christmas/tree.svg',
  'christmas-flake': '/decorations/christmas/flake.svg',
  'christmas-cover': '/decorations/christmas/cover.svg',
  'christmas-v2-nav': '/decorations/christmas/ecfc-christmas-nav-pine-bells-v2.svg',
  'christmas-v2-tail': '/decorations/christmas/ecfc-christmas-nav-continuation.svg',
  'christmas-v2-cap': '/decorations/christmas/ecfc-christmas-logo-cap-v2.svg',
  'christmas-v2-garland': '/decorations/christmas/ecfc-christmas-garland.svg',
  'christmas-v2-hero': '/decorations/christmas/ecfc-christmas-hero-evergreen.svg',
  'christmas-v2-accent': '/decorations/christmas/ecfc-christmas-bauble-accent.svg',
  'christmas-v6-beam': '/decorations/christmas/ecfc-christmas-v6-walnut-beam.svg',
  'christmas-v6-cap': '/decorations/christmas/ecfc-christmas-v6-level-logo-cap.svg',
  'christmas-v7-desktop-a-rear': '/decorations/christmas/ecfc-christmas-v7-desktop-a-rear.svg',
  'christmas-v7-desktop-a-face': '/decorations/christmas/ecfc-christmas-v7-desktop-a-face.svg',
  'christmas-v7-desktop-b-rear': '/decorations/christmas/ecfc-christmas-v7-desktop-b-rear.svg',
  'christmas-v7-desktop-b-face': '/decorations/christmas/ecfc-christmas-v7-desktop-b-face.svg',
  'christmas-v7-mobile-rear': '/decorations/christmas/ecfc-christmas-v7-mobile-rear.svg',
  'christmas-v7-mobile-face': '/decorations/christmas/ecfc-christmas-v7-mobile-face.svg',
  'christmas-v16-dock-pine-left': '/decorations/christmas/ecfc-christmas-v16-dock-pine-left.svg',
  'christmas-v16-dock-pine-right': '/decorations/christmas/ecfc-christmas-v16-dock-pine-right.svg',
  'christmas-v15-dock-pine-left': '/decorations/christmas/ecfc-christmas-v15-dock-pine-left.svg',
  'christmas-v15-dock-pine-right': '/decorations/christmas/ecfc-christmas-v15-dock-pine-right.svg',
  'christmas-v14-dock-snow-shelf': '/decorations/christmas/ecfc-christmas-v14-dock-snow-shelf.svg',
  'christmas-v12-left-lights': '/decorations/christmas/ecfc-christmas-v12-left-lights.svg',
  'christmas-v11-trim-left': '/decorations/christmas/ecfc-christmas-v11-trim-left.svg',
  'christmas-v11-trim-right': '/decorations/christmas/ecfc-christmas-v11-trim-right.svg',
  'christmas-v10-panel-top': '/decorations/christmas/ecfc-christmas-v10-panel-top.svg',
  'christmas-v10-walnut': '/decorations/christmas/ecfc-christmas-v10-walnut.svg',
  'christmas-v10-garland-desktop': '/decorations/christmas/ecfc-christmas-v10-garland-desktop.svg',
  'christmas-v10-garland-desktop-glints': '/decorations/christmas/ecfc-christmas-v10-garland-desktop-glints.svg',
  'christmas-v10-garland-mobile': '/decorations/christmas/ecfc-christmas-v10-garland-mobile.svg',
  'christmas-v10-garland-mobile-glints': '/decorations/christmas/ecfc-christmas-v10-garland-mobile-glints.svg',
  'christmas-v4-pine-glints': '/decorations/christmas/v4/pine-glints.svg',
  'christmas-v4-shun-hat': '/decorations/christmas/v4/shun-hat.svg',
  'christmas-v4-shun-pine-left': '/decorations/christmas/v4/shun-pine-left.svg',
  'christmas-v4-shun-pine-right': '/decorations/christmas/v4/shun-pine-right.svg',
  'christmas-v4-shun-slope': '/decorations/christmas/v4/shun-slope.svg',
  'christmas-v4-shun-flake': '/decorations/christmas/v4/shun-flake.svg',
  'christmas-v4-shun-button-snow-left': '/decorations/christmas/v4/shun-button-snow-left.svg',
  'christmas-v4-shun-button-snow-right': '/decorations/christmas/v4/shun-button-snow-right.svg',
  'christmas-v4-shun-paper': '/decorations/christmas/v4/shun-paper.svg',
  'christmas-v4-wood': '/decorations/christmas/v4/wood.svg',
  'christmas-v4-pine': '/decorations/christmas/v4/pine.svg',
  'christmas-v4-bow': '/decorations/christmas/v4/bow.svg',
  'christmas-v4-top-snow': '/decorations/christmas/v4/snow-top.svg',
  'christmas-v4-dock': '/decorations/christmas/v4/dock.svg',
  'christmas-v4-bottom-snow': '/decorations/christmas/v4/snow-bottom.svg',
  'christmas-v4-icon-home': '/decorations/christmas/v4/icon-home.svg',
  'christmas-v4-icon-plaza': '/decorations/christmas/v4/icon-plaza.svg',
  'christmas-v4-icon-center': '/decorations/christmas/v4/icon-center.svg',
  'christmas-v4-icon-music': '/decorations/christmas/v4/icon-music.svg',
  'christmas-v4-icon-me': '/decorations/christmas/v4/icon-me.svg',
  'christmas-v9-garland-desktop': '/decorations/christmas/ecfc-christmas-v9-garland-desktop.svg',
  'christmas-v9-garland-desktop-glints': '/decorations/christmas/ecfc-christmas-v9-garland-desktop-glints.svg',
  'christmas-v9-garland-mobile': '/decorations/christmas/ecfc-christmas-v9-garland-mobile.svg',
  'christmas-v9-garland-mobile-glints': '/decorations/christmas/ecfc-christmas-v9-garland-mobile-glints.svg',
  'christmas-v9-nav-center': '/decorations/christmas/ecfc-christmas-v9-nav-center.svg',
  'christmas-v9-nav-home': '/decorations/christmas/ecfc-christmas-v9-nav-home.svg',
  'christmas-v9-nav-me': '/decorations/christmas/ecfc-christmas-v9-nav-me.svg',
  'christmas-v9-nav-music': '/decorations/christmas/ecfc-christmas-v9-nav-music.svg',
  'christmas-v9-nav-plaza': '/decorations/christmas/ecfc-christmas-v9-nav-plaza.svg',
  'christmas-v9-snow': '/decorations/christmas/ecfc-christmas-v9-snow.svg',
  'christmas-v9-panel-greeting': '/decorations/christmas/ecfc-christmas-v9-panel-greeting.svg',
  'christmas-v9-panel-bottom': '/decorations/christmas/ecfc-christmas-v9-panel-bottom.svg',
  'christmas-v9-panel-left': '/decorations/christmas/ecfc-christmas-v9-panel-left.svg',
  'christmas-v9-panel-right': '/decorations/christmas/ecfc-christmas-v9-panel-right.svg',
  'christmas-v9-panel-top-glints': '/decorations/christmas/ecfc-christmas-v9-panel-top-glints.svg',
  'christmas-v9-panel-top': '/decorations/christmas/ecfc-christmas-v9-panel-top.svg',
  'christmas-v3-bottom': '/decorations/christmas/ecfc-christmas-v3-bottom-fir-tile.svg',
  'christmas-v3-notch': '/decorations/christmas/ecfc-christmas-v3-bottom-notch-wire.svg',
} as const

export type DecorationAssetPlacement = {
  assetId: string
  width: number
  height: number
  scale: number
  x: number
  y: number
  opacity: number
  layer: typeof decorationLayers[number]
  animation: typeof decorationAnimations[number]
  devices: typeof decorationDevices[number][]
  schemes: typeof decorationSchemes[number][]
  category: typeof decorationCategories[number]
}

export type DecorationEligibility =
  | { type: 'PUBLIC' }
  | { type: 'ALLOWLIST'; userIds: string[] }
  | { type: 'ACTIVITY'; activityId: string }
  | { type: 'CONDITIONS'; mode: 'ALL' | 'ANY'; conditions: Array<{ type: 'BADGE' | 'ACTIVITY'; id: string }> }

export type DecorationPack = {
  id: string
  revision: number
  name: string
  description: string
  coverAssetId: string
  status: 'DRAFT' | 'PUBLISHED' | 'UNLISTED' | 'DELETED'
  startsAt: string
  endsAt: string
  eligibility: DecorationEligibility
  endBehavior: 'CLASSIC' | 'PREVIOUS' | 'CONTINUE'
  slots: Partial<Record<DecorationSlot, DecorationAssetPlacement[]>>
}

export type PublicDecorationPack = Omit<DecorationPack, 'eligibility'>
export type DecorationAsset = { id: string; url: string; width?: number; height?: number }
export type DecorationChoice = { mode: 'AUTO' | 'CLASSIC' } | { mode: 'PACK'; packId: string }
type StoredDecorationChoice = { mode: 'AUTO' | 'CLASSIC' } | { mode: 'PACK'; packId: string; selectedAt: string }
export type DecorationControls = { snow: boolean; lights: boolean; nav: boolean; density: DecorationDensity }
export type DecorationPreferenceInput = DecorationChoice & DecorationControls
export type DecorationPreference = StoredDecorationChoice & DecorationControls & { previous?: StoredDecorationChoice }
export type DecorationRuntime = { defaultPackId: string | null; revision: number }
export type DecorationSnapshot = {
  preference: DecorationPreference
  activePack: PublicDecorationPack | null
  availablePacks: PublicDecorationPack[]
  assets: DecorationAsset[]
  nextBoundaryAt: string | null
}
export const siteDecorationEndpoint = '/api/site-decoration'
export const siteDecorationSyncKey = 'ecfc:site-decoration-revision'

export type DecorationAdminSnapshot = { packs: DecorationPack[]; runtime: DecorationRuntime; assets: DecorationAsset[] }

export const defaultDecorationPreference: DecorationPreference = {
  mode: 'AUTO', snow: true, lights: true, nav: true, density: 'STANDARD',
}

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
const enumValue = <T extends string>(v: unknown, items: readonly T[]): v is T =>
  typeof v === 'string' && (items as readonly string[]).includes(v)
const enumList = <T extends string>(v: unknown, items: readonly T[]): v is T[] =>
  Array.isArray(v) && v.length > 0 && v.length <= items.length && new Set(v).size === v.length &&
  v.every((entry) => enumValue(entry, items))
const numberIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const textIn = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v.trim().length >= min && v.trim().length <= max
const targetId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v)
export const decorationPackId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,48}$/.test(v)
export const uploadedDecorationAssetId = (v: unknown): v is string => typeof v === 'string' && /^asset-[a-f0-9]{32}$/.test(v)
export const decorationAssetId = (v: unknown): v is string => uploadedDecorationAssetId(v) ||
  (typeof v === 'string' && Object.hasOwn(builtinDecorationAssets, v))
export const decorationRevision = (v: unknown): v is number => numberIn(v, 0, 1_000_000) && Number.isInteger(v)

function instant(v: unknown): string | undefined {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v)) return
  const date = new Date(v)
  if (!Number.isFinite(date.getTime())) return
  const iso = date.toISOString()
  return v === iso || v === iso.replace('.000Z', 'Z') ? iso : undefined
}

/** Stable conversion independent of the browser/host's local timezone. */
export function beijingDecorationTime(value: string): string | undefined {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return
  const at = instant(value + ':00Z')
  return at ? new Date(Date.parse(at) - 8 * 60 * 60 * 1000).toISOString() : undefined
}

function parseEligibility(v: unknown): DecorationEligibility | undefined {
  if (!record(v)) return
  if (v.type === 'PUBLIC') return { type: 'PUBLIC' }
  if (v.type === 'ACTIVITY' && targetId(v.activityId)) return { type: 'ACTIVITY', activityId: v.activityId }
  if (v.type === 'ALLOWLIST' && Array.isArray(v.userIds) && v.userIds.length > 0 && v.userIds.length <= 200 &&
    v.userIds.every(targetId)) return { type: 'ALLOWLIST', userIds: [...new Set<string>(v.userIds)] }
  if (v.type === 'CONDITIONS' && enumValue(v.mode, ['ALL', 'ANY']) &&
    Array.isArray(v.conditions) && v.conditions.length > 0 && v.conditions.length <= 8) {
    const conditions: Array<{ type: 'BADGE' | 'ACTIVITY'; id: string }> = []
    for (const condition of v.conditions) {
      if (!record(condition) || !enumValue(condition.type, ['BADGE', 'ACTIVITY']) || !targetId(condition.id)) return
      conditions.push({ type: condition.type, id: condition.id })
    }
    return { type: 'CONDITIONS', mode: v.mode, conditions }
  }
}

function parsePlacement(v: unknown, slot: DecorationSlot): DecorationAssetPlacement | undefined {
  if (!record(v) || !decorationAssetId(v.assetId) || !numberIn(v.width, 8, 768) || !numberIn(v.height, 8, 384) ||
    !numberIn(v.scale, .25, 2) || !numberIn(v.x, -96, 96) || !numberIn(v.y, -96, 96) || !numberIn(v.opacity, 0, 1) ||
    !enumValue(v.layer, decorationLayers) || !enumValue(v.animation, decorationAnimations) ||
    !enumList(v.devices, decorationDevices) || !enumList(v.schemes, decorationSchemes) ||
    !enumValue(v.category, decorationCategories)) return
  if (v.animation === 'SNOW' && (slot !== 'effect' || v.category !== 'SNOW')) return
  if (slot === 'effect' && v.animation !== 'SNOW') return
  if (!enumValue(slot, ['background', 'home', 'effect', 'desktop-topbar', 'mobile-topbar']) &&
    (v.width * v.scale > 220 || v.height * v.scale > 128)) return
  return {
    assetId: v.assetId, width: v.width, height: v.height, scale: v.scale, x: v.x, y: v.y,
    opacity: v.opacity, layer: v.layer, animation: v.animation,
    devices: [...v.devices], schemes: [...v.schemes], category: v.category,
  }
}

export function parseDecorationPack(v: unknown): DecorationPack | undefined {
  if (!record(v) || !decorationPackId(v.id) || !decorationRevision(v.revision) || !textIn(v.name, 1, 64) ||
    !textIn(v.description, 0, 300) || !decorationAssetId(v.coverAssetId) ||
    !enumValue(v.status, ['DRAFT', 'PUBLISHED', 'UNLISTED', 'DELETED']) ||
    !enumValue(v.endBehavior, ['CLASSIC', 'PREVIOUS', 'CONTINUE']) || !record(v.slots)) return
  const startsAt = instant(v.startsAt), endsAt = instant(v.endsAt), eligibility = parseEligibility(v.eligibility)
  if (!startsAt || !endsAt || endsAt <= startsAt || !eligibility) return
  const slots: DecorationPack['slots'] = {}
  let total = 0
  for (const [slot, placements] of Object.entries(v.slots)) {
    if (!enumValue(slot, decorationSlots) || !Array.isArray(placements) || placements.length > (slot === 'effect' ? 1 : 4)) return
    total += placements.length
    slots[slot] = []
    for (const placement of placements) {
      const safe = parsePlacement(placement, slot)
      if (!safe) return
      slots[slot].push(safe)
    }
  }
  if (total > 36 || (v.status === 'PUBLISHED' && total === 0)) return
  return {
    id: v.id, revision: v.revision, name: v.name.trim(), description: v.description.trim(),
    coverAssetId: v.coverAssetId, status: v.status, startsAt, endsAt, eligibility, endBehavior: v.endBehavior, slots,
  }
}

function parseControls(v: Record<string, unknown>): DecorationControls | undefined {
  if (typeof v.snow !== 'boolean' || typeof v.lights !== 'boolean' || typeof v.nav !== 'boolean' ||
    !enumValue(v.density, decorationDensities)) return
  return { snow: v.snow, lights: v.lights, nav: v.nav, density: v.density }
}

export function parseDecorationPreferenceInput(v: unknown): DecorationPreferenceInput | undefined {
  if (!record(v)) return
  const controls = parseControls(v)
  if (!controls) return
  if (v.mode === 'AUTO' || v.mode === 'CLASSIC') return { mode: v.mode, ...controls }
  if (v.mode === 'PACK' && decorationPackId(v.packId)) return { mode: 'PACK', packId: v.packId, ...controls }
}

function parseStoredChoice(v: unknown): StoredDecorationChoice | undefined {
  if (!record(v)) return
  if (v.mode === 'AUTO' || v.mode === 'CLASSIC') return { mode: v.mode }
  if (v.mode === 'PACK' && decorationPackId(v.packId)) {
    const selectedAt = instant(v.selectedAt)
    return selectedAt ? { mode: 'PACK', packId: v.packId, selectedAt } : undefined
  }
}

export function parseDecorationPreference(v: unknown): DecorationPreference | undefined {
  if (!record(v)) return
  const choice = parseStoredChoice(v), controls = parseControls(v), previous = parseStoredChoice(v.previous)
  return choice && controls ? { ...choice, ...controls, ...(previous ? { previous } : {}) } : undefined
}

export function toPublicDecorationPack({ eligibility, ...pack }: DecorationPack): PublicDecorationPack {
  void eligibility
  return pack
}

export function decorationAvailability(pack: DecorationPack, now: string): 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'HIDDEN' {
  if (pack.status !== 'PUBLISHED') return 'HIDDEN'
  if (now < pack.startsAt) return 'SCHEDULED'
  if (now >= pack.endsAt) return 'ENDED'
  return 'ACTIVE'
}

export function resolveDecorationPack({
  packs, defaultPackId, preference, eligibleIds, now,
}: {
  packs: DecorationPack[]
  defaultPackId: string | null
  preference: DecorationPreference
  eligibleIds: ReadonlySet<string>
  now: string
}): DecorationPack | null {
  const find = (id: string | null) => packs.find((p) => p.id === id && eligibleIds.has(p.id))
  const choice = (requested: StoredDecorationChoice, mayFallback: boolean): DecorationPack | null => {
    if (requested.mode === 'CLASSIC') return null
    const pack = find(requested.mode === 'PACK' ? requested.packId : defaultPackId)
    if (!pack) return null
    const availability = decorationAvailability(pack, now)
    if (availability === 'ACTIVE') return pack
    if (availability !== 'ENDED' || requested.mode !== 'PACK') return null
    if (pack.endBehavior === 'CONTINUE' && requested.selectedAt >= pack.startsAt && requested.selectedAt < pack.endsAt) return pack
    return pack.endBehavior === 'PREVIOUS' && mayFallback && preference.previous
      ? choice(preference.previous, false) : null
  }
  return choice(preference, true)
}

export function decorationAssetIds(pack: DecorationPack | PublicDecorationPack): string[] {
  return [...new Set([pack.coverAssetId, ...Object.values(pack.slots).flatMap((entries) => entries.map((entry) => entry.assetId))])]
}
