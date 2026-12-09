import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { colorContrast, ENTERTAINMENT_PRESETS, entertainmentBackground, entertainmentPalette, hexFromHsv, hexFromRgb, hsvFromHex, parseEntertainmentTheme, readHex, rgbFromHex } from '../lib/entertainment-theme'

test('twelve unique proper presets; the default persists as null and excludes invalid CSS', () => {
  assert.equal(ENTERTAINMENT_PRESETS.length, 12)
  assert.equal(new Set(ENTERTAINMENT_PRESETS.map((item) => item.color)).size, 12)
  for (const preset of ENTERTAINMENT_PRESETS) assert.equal(parseEntertainmentTheme(preset.id), preset.id === 'classic' ? null : preset.id)
  assert.equal(parseEntertainmentTheme('#AF09fC'), '#af09fc')
  for (const invalid of [undefined, 7, {}, 'white', '#abc', ';display:none', '#00110088']) assert.equal(parseEntertainmentTheme(invalid), undefined)
})

test('HSV, RGB and HEX round trip extreme, gray, and mixed colors', () => {
  for (const value of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#23a0fb', '#98ab10'] as const) {
    assert.equal(hexFromHsv(hsvFromHex(value)), value)
    assert.equal(hexFromRgb(rgbFromHex(value)), value)
  }
  assert.equal(hexFromHsv([359, 0, 100]), '#ffffff')
  assert.equal(readHex('#B1c'), '#bb11cc')
  assert.equal(readHex(' 001122 '), '#001122')
})

test('preset and representative RGB cube: text, interactive accents and semantic feedback meet contrast', () => {
  const custom = new Set(['#000000', '#ffffff', '#777777', '#808080', '#ffff00', '#ff00ee', '#010103', '#adb549', '#799372', '#020800'] as const)
  const colors = new Set<`#${string}`>([...custom, ...ENTERTAINMENT_PRESETS.map((item) => item.color)])
  for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) colors.add(hexFromRgb([r, g, b]))
  for (const background of colors) {
    const palette = entertainmentPalette(background)
    assert.equal(palette.page, background)
    const surfaces = [palette.page, palette.secondary, palette.card, palette.dialog, palette.input, palette.selected, palette.hover]
    for (const surface of surfaces) {
      for (const text of [palette.foreground, palette.muted, palette.auxiliary, palette.accent, palette.success, palette.danger, palette.warning]) {
        assert.ok(colorContrast(text, surface) >= 4.5, `${background} / ${surface} / ${text}`)
      }
      assert.ok(colorContrast(palette.border, surface) >= 3, `${background} / ${surface}`)
    }
    assert.ok(colorContrast(palette.accentInk, palette.accent) >= 4.5, background)
    assert.notEqual(palette.card, palette.page)
  }
})

test('account theme is separate from paper/global navigation and all live routes are scoped', () => {
  const source = (name: string) => readFileSync(name, 'utf8')
  assert.match(source('app/games/layout.tsx'), /EntertainmentThemeRoute route="games"/)
  assert.match(source('app/entertainment/guess-song/leaderboard/layout.tsx'), /EntertainmentThemeRoute route="legacy"/)
  const component = source('components/games/EntertainmentThemeFrame.tsx')
  assert.match(component, /is|excluded/)
  assert.match(component, /daily-prescription-route-root/)
  assert.match(component, /data-entertainment-theme=\{seed \?\? undefined\}/)
  assert.doesNotMatch(component, /document\.documentElement|document\.body|\.dataset\.theme/)
  assert.match(component, /paint\(footer, drawn, css, true\)/)
  assert.doesNotMatch(source('components/layout/AppShell.tsx'), /entertainmentTheme|entertainment-theme/)
  assert.equal(entertainmentBackground(null), '#071c19')
})
