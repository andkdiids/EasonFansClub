export const ENTERTAINMENT_PRESETS = [
  { id: 'classic', label: '经典墨绿', color: '#071c19' },
  { id: 'pure-black', label: '纯粹黑', color: '#111111' },
  { id: 'minimal-white', label: '极简白', color: '#fafafa' },
  { id: 'deep-ocean', label: '深海蓝', color: '#101d37' },
  { id: 'twilight', label: '暮色紫', color: '#272234' },
  { id: 'wine', label: '复古酒红', color: '#381f29' },
  { id: 'warm-ivory', label: '暖调米白', color: '#eee7da' },
  { id: 'graphite', label: '高级灰', color: '#303136' },
  { id: 'forest', label: '森林绿', color: '#20382e' },
  { id: 'mist-blue', label: '雾霾蓝', color: '#c6d5e1' },
  { id: 'soft-pink', label: '柔雾粉', color: '#ead4dc' },
  { id: 'caramel', label: '焦糖棕', color: '#674b3e' },
] as const

export type HexColor = `#${string}`
export type EntertainmentTheme = Exclude<(typeof ENTERTAINMENT_PRESETS)[number]['id'], 'classic'> | HexColor | null
export type RGB = [number, number, number]
export type HSV = [number, number, number]

export function readHex(input: string): HexColor | null {
  const value = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(value)) return `#${Array.from(value, (ch) => ch + ch).join('').toLowerCase()}`
  return /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : null
}

export function parseEntertainmentTheme(value: unknown): EntertainmentTheme | undefined {
  if (value === null || value === 'classic') return null
  if (typeof value !== 'string') return undefined
  const preset = ENTERTAINMENT_PRESETS.find((item) => item.id === value)
  if (preset && preset.id !== 'classic') return preset.id
  return /^#[a-f\d]{6}$/i.test(value) ? readHex(value) ?? undefined : undefined
}

export function rgbFromHex(hex: HexColor): RGB {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
}

export function hexFromRgb(rgb: RGB): HexColor {
  return `#${rgb.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')}`
}

export function hsvFromHex(hex: HexColor): HSV {
  const [r, g, b] = rgbFromHex(hex).map((value) => value / 255)
  const max = Math.max(r, g, b), range = max - Math.min(r, g, b)
  let hue = !range ? 0 : max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range
  hue = (hue * 60 + 360) % 360
  return [hue, max ? range / max * 100 : 0, max * 100]
}

export function hexFromHsv([hue, saturation, value]: HSV): HexColor {
  const h = ((hue % 360) + 360) % 360
  const s = Math.min(100, Math.max(0, saturation)) / 100, v = Math.min(100, Math.max(0, value)) / 100
  const chroma = v * s, x = chroma * (1 - Math.abs(h / 60 % 2 - 1)), offset = v - chroma
  const sectors: RGB[] = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]]
  const [r, g, b] = sectors[Math.floor(h / 60)]
  return hexFromRgb([(r + offset) * 255, (g + offset) * 255, (b + offset) * 255])
}

function mix(a: HexColor, b: HexColor, ratio: number): HexColor {
  const [r, g, blue] = rgbFromHex(a), [rr, gg, bb] = rgbFromHex(b)
  return hexFromRgb([r + (rr - r) * ratio, g + (gg - g) * ratio, blue + (bb - blue) * ratio])
}

function luminance(color: HexColor): number {
  const [r, g, b] = rgbFromHex(color).map((raw) => {
    const rgb = raw / 255
    return rgb <= 0.04045 ? rgb / 12.92 : ((rgb + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

export function colorContrast(a: HexColor, b: HexColor): number {
  const first = luminance(a), second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

export function entertainmentBackground(theme: EntertainmentTheme): HexColor {
  return theme?.startsWith('#') ? theme as HexColor : (ENTERTAINMENT_PRESETS.find((item) => item.id === theme)?.color ?? ENTERTAINMENT_PRESETS[0].color)
}

export function entertainmentPalette(theme: EntertainmentTheme) {
  const page = entertainmentBackground(theme)
  const black = '#000000' as const, white = '#ffffff' as const
  const light = colorContrast(black, page) >= colorContrast(white, page)
  const foreground = light ? black : white
  const neutral = light ? white : black
  // Surfaces move away from the ink, never toward it: even the threshold
  // backgrounds retain >=4.5:1 contrast on every UI surface.
  const shade = (distance: number, extremeDistance: number) => mix(page, neutral, distance) === page ? mix(page, foreground, extremeDistance) : mix(page, neutral, distance)
  const secondary = shade(.09, .035)
  const card = shade(.17, .067)
  const dialog = shade(.25, .09)
  const input = shade(.20, .055)
  const selected = shade(.27, .10)
  const hover = shade(.31, .12)
  const surfaces = [page, secondary, card, dialog, input, selected, hover]
  const readable = (value: HexColor, goal = 4.5, choices = surfaces) => {
    for (let n = 0; n <= 32; n++) {
      const candidate = mix(value, foreground, n / 32)
      if (choices.every((surface) => colorContrast(candidate, surface) >= goal)) return candidate
    }
    return foreground
  }
  const [hue, saturation] = hsvFromHex(page)
  const accentHue = saturation < 9 ? 164 : (hue + 12) % 360
  const accent = readable(hexFromHsv([accentHue, light ? 75 : 58, light ? 45 : 93]))
  const accentInk = colorContrast(black, accent) >= colorContrast(white, accent) ? black : white
  const semantic = (h: number) => readable(hexFromHsv([h, light ? 92 : 57, light ? 43 : 96]))
  return {
    scheme: light ? 'light' as const : 'dark' as const, page, secondary, card, dialog, foreground,
    muted: readable(mix(foreground, page, .29)), auxiliary: readable(mix(foreground, page, .45)),
    border: readable(mix(page, foreground, .33), 3),
    separator: mix(page, foreground, .18), accent, accentInk, input, selected, hover,
    success: semantic(151), danger: semantic(7), warning: semantic(40),
  }
}
