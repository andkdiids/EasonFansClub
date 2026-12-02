/**
 * App beta.38 每日处方版式算法（procedural-v3-paper-identity）。
 * 移植自 src/lib/prescription-visual-spec.ts；种子只取日期 + 歌曲 + 歌词，
 * 因此同一份处方在 App 与 Web 得到相同调色板、纸张角度与黑胶位置。
 */
export type PrescriptionLayout = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J'

export type PrescriptionPalette = Readonly<{
  id: string
  background: string
  secondary: string
  paper: string
  ink: string
  accent: string
}>

export type PrescriptionVisualInput = Readonly<{
  dateKey: string
  prescriptionId?: string | null
  songId?: string | null
  songTitle?: string | null
  lyricText?: string | null
}>

export type PrescriptionAccentBlock = Readonly<{
  x: number
  y: number
  width: number
  height: number
  color: 'secondary' | 'accent'
  rotation: number
}>

export type PrescriptionVinyl = Readonly<{
  x: number
  y: number
  radiusScale: number
  rotation: number
  labelColor: string
  labelRadiusRatio: number
  grooveCount: number
}>

export type PrescriptionVisualSpec = Readonly<{
  seed: number
  layout: PrescriptionLayout
  palette: PrescriptionPalette
  paperRotation: number
  paperX: number
  paperY: number
  paperScale: number
  titleAlignment: 'left' | 'center'
  titlePosition: Readonly<{ x: number; y: number; width: number; height: number }>
  quotePosition: Readonly<{ x: number; y: number; width: number; height: number }>
  rewardPosition: Readonly<{ x: number; y: number; width: number; height: number }>
  datePosition: Readonly<{ x: number; y: number; width: number }>
  decorativeLine: Readonly<{ x: number; y: number; width: number; rotation: number }>
  stripes: readonly PrescriptionAccentBlock[]
  accentBlocks: readonly PrescriptionAccentBlock[]
  vinyls: readonly PrescriptionVinyl[]
  starPositions: readonly Readonly<{ x: number; y: number; scale: number; rotation: number }>[]
}>

export const PRESCRIPTION_PALETTE: readonly PrescriptionPalette[] = [
  { id: 'cobalt-coral', background: '#1556B8', secondary: '#EF493B', paper: '#FFF4D8', ink: '#17202A', accent: '#F5C84C' },
  { id: 'warm-red', background: '#D83232', secondary: '#F2B93B', paper: '#FFF7E7', ink: '#27221F', accent: '#1659A8' },
  { id: 'mustard-blue', background: '#E5B83D', secondary: '#245EAA', paper: '#FFF8E8', ink: '#1E252B', accent: '#D94B39' },
  { id: 'forest-orange', background: '#236744', secondary: '#E9783F', paper: '#F4EBD4', ink: '#17221C', accent: '#F1C84A' },
  { id: 'burnt-purple', background: '#D96838', secondary: '#523B86', paper: '#FFF1DC', ink: '#241E27', accent: '#F2C54D' },
  { id: 'violet-paper', background: '#5946A1', secondary: '#E5524D', paper: '#FFF4D7', ink: '#20212B', accent: '#EEC94C' },
  { id: 'paper-cobalt', background: '#F1E8D0', secondary: '#194E9A', paper: '#FFFDF5', ink: '#1D2631', accent: '#E34D3A' },
  { id: 'charcoal-yellow', background: '#272A2E', secondary: '#E9B83C', paper: '#F4EEDC', ink: '#202328', accent: '#E45643' },
] as const

export const PRESCRIPTION_LAYOUTS: readonly PrescriptionLayout[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']

export const PRESCRIPTION_ARTWORK_VERSION = 'procedural-v3-paper-identity'
export const MIN_TITLE_QUOTE_GAP = 64
const VINYL_LABELS = ['#D94735', '#D94735', '#E45236', '#CF3E32', '#EFC448', '#2359A0', '#F3E6C5'] as const

function hashIdentity(value: string) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function createPrescriptionSeed(input: PrescriptionVisualInput) {
  const contentIdentity = input.songTitle || input.songId || 'no-song'
  const identity = ['daily-rx', input.dateKey, contentIdentity]
  if (input.lyricText?.trim()) identity.push(input.lyricText.trim())
  return hashIdentity(identity.join('|'))
}

export function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state += 0x6D2B79F5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function resolvePrescriptionVisual(input: PrescriptionVisualInput, forcedLayout?: PrescriptionLayout): PrescriptionVisualSpec {
  const seed = createPrescriptionSeed(input)
  const paletteRandom = seededRandom(seed)
  const layoutRandom = seededRandom(seed ^ 0x6d2b79f5)
  const variation = seededRandom(seed ^ 0x9e3779b9 ^ (forcedLayout ? hashIdentity(forcedLayout) : 0))
  const range = (min: number, max: number) => min + variation() * (max - min)
  const palette = PRESCRIPTION_PALETTE[Math.floor(paletteRandom() * PRESCRIPTION_PALETTE.length)]!
  const layout = forcedLayout || PRESCRIPTION_LAYOUTS[Math.floor(layoutRandom() * PRESCRIPTION_LAYOUTS.length)]!
  const exposure = Math.floor(variation() * 5)
  const paperScale = range(0.86, 0.92)
  const paperWidth = 860 * paperScale
  const paperHeight = 1270 * paperScale
  const paperX = exposure === 1 || exposure === 3 ? range(225, 245) : exposure === 4 ? range(135, 180) : range(50, 80)
  const paperY = exposure === 4 ? range(255, 280) : exposure === 2 || exposure === 3 ? range(65, 105) : range(135, 205)
  const paperRotation = (variation() < 0.5 ? -1 : 1) * range(1.4, 3.9)
  const labelRadiusRatio = range(0.28, 0.33)
  const center = exposure === 0 ? { x: range(965, 985), y: range(650, 1120) }
    : exposure === 1 ? { x: range(90, 110), y: range(600, 1100) }
      : exposure === 2 ? { x: range(860, 940), y: range(1375, 1400) }
        : exposure === 3 ? { x: range(110, 210), y: range(1375, 1400) }
          : { x: range(400, 720), y: range(115, 130) }
  const makeVinyl = (x: number, y: number, radiusScale: number): PrescriptionVinyl => ({
    x: x / 1080, y: y / 1536, radiusScale, rotation: range(-180, 180),
    labelColor: forcedLayout === 'A' ? '#D94735' : VINYL_LABELS[Math.floor(variation() * VINYL_LABELS.length)]!,
    labelRadiusRatio, grooveCount: 3 + Math.floor(variation() * 4),
  })
  const vinyls = [makeVinyl(center.x, center.y, range(0.76, 0.92))]
  if (variation() < 0.26) vinyls.push(makeVinyl(exposure === 1 ? 940 : 135, range(1200, 1370), range(0.3, 0.4)))
  const stripes: PrescriptionAccentBlock[] = Array.from({ length: 1 + Math.floor(variation() * 3) }, () => ({
    x: range(-0.16, 0.35), y: range(0.08, 0.87), width: range(0.72, 1.3), height: range(0.04, 0.13),
    rotation: range(-23, 23), color: variation() < 0.65 ? 'secondary' : 'accent',
  }))
  const accentBlocks: PrescriptionAccentBlock[] = Array.from({ length: 1 + Math.floor(variation() * 3) }, () => ({
    x: range(-0.06, 0.9), y: range(-0.03, 0.9), width: range(0.08, 0.28), height: range(0.14, 0.5),
    rotation: range(-16, 16), color: variation() < 0.5 ? 'secondary' : 'accent',
  }))
  const titlePosition = { x: range(72, 100), y: range(310, 370), width: 660, height: 155 }
  const quotePosition = { x: range(70, 105), y: titlePosition.y + titlePosition.height + range(MIN_TITLE_QUOTE_GAP, 110), width: 650, height: 265 }
  const rewardPosition = { x: range(90, 150), y: range(997, 1040), width: 600, height: 65 }
  const datePosition = { x: range(500, 550), y: range(1140, 1170), width: 230 }
  const decorativeLine = { x: range(310, 465), y: rewardPosition.y - range(34, 48), width: range(100, 220), rotation: range(-5, 5) }
  const starPositions = [
    { x: range(100, 180), y: range(210, 245), scale: range(0.7, 1.3), rotation: range(-35, 35) },
    { x: range(690, 750), y: range(1200, 1230), scale: range(0.6, 0.95), rotation: range(-35, 35) },
  ]
  const safePaperX = Math.min(paperX, 1080 - paperWidth - 28)
  const safePaperY = Math.min(paperY, 1536 - paperHeight - 38)
  return {
    seed,
    layout,
    palette,
    paperRotation,
    paperX: safePaperX,
    paperY: safePaperY,
    paperScale,
    titleAlignment: variation() < 0.4 ? 'left' : 'center',
    titlePosition, quotePosition, rewardPosition, datePosition, decorativeLine,
    stripes,
    accentBlocks,
    vinyls,
    starPositions,
  }
}
