import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { hasEmbeddedTextCoverMedia, formatTextCoverDate, TEXT_COVER_V1, TEXT_COVER_V2, textCoverForPost, textCoverTitleLayout } from '../lib/text-post-artistic-cover'

test('the V1 gallery has a fixed thirty unique slots and broadly distributes sequential IDs', () => {
  assert.equal(TEXT_COVER_V1.length, 30)
  assert.equal(textCoverForPost('post-0', 1)[0], 'linen-fold')
  assert.equal(textCoverForPost('post-1', 1)[0], 'woodblock-dusk')
  assert.equal(textCoverForPost('historical-post-protected', 1)[0], 'lunar-orbit')
  assert.equal(new Set(TEXT_COVER_V1.map((cover) => cover[0])).size, 30)
  const posts = Array.from({ length: 600 }, (_, index) => textCoverForPost('post-' + index, 1)[0])
  assert.equal(new Set(posts).size, 30)
  assert.deepEqual(posts, Array.from({ length: 600 }, (_, index) => textCoverForPost('post-' + index, 1)[0]))
})

test('cover date uses actual public time in Shanghai and never guesses a missing date', () => {
  assert.equal(formatTextCoverDate('2026-12-31T16:10:00.000Z'), '2027.01.01')
  assert.equal(formatTextCoverDate('2026-12-31T15:59:59.000Z'), '2026.12.31')
  assert.equal(formatTextCoverDate(null), null)
  assert.equal(formatTextCoverDate('invalid'), null)
})

test('vertical typography only applies to short Han titles with appropriate characters', () => {
  assert.equal(textCoverTitleLayout('没有名字的旅程', 'vertical').layout, 'vertical')
  assert.equal(textCoverTitleLayout('December 12 中国站', 'vertical').layout, 'left')
  assert.equal(textCoverTitleLayout('听歌 🎵', 'vertical').layout, 'left')
  assert.equal(textCoverTitleLayout('長'.repeat(60), 'vertical').scale, 'dense')
})

test('inline media is excluded even without attachment rows', () => {
  assert.equal(hasEmbeddedTextCoverMedia('Text <img src="/stored/a.png">', null), true)
  assert.equal(hasEmbeddedTextCoverMedia('Text', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'image' }] }] }), true)
  assert.equal(hasEmbeddedTextCoverMedia('Topic about images', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'photo' }] }] }), false)
})

test('all fixed V1 images are local compact SVG with genuinely distinct paths and safe foreground contrast', () => {
  const signatures = new Set<string>()
  const styles = readFileSync('app/globals.css', 'utf8')
  let bytes = 0
  const luminance = (color: string) => {
    const rgb = color.match(/[0-9a-f]{2}/gi)!.map((channel) => parseInt(channel, 16) / 255)
    return rgb.map((component) => component <= .04045 ? component / 12.92 : ((component + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
  }
  for (const [id, , paper, ink] of TEXT_COVER_V1) {
    const svg = readFileSync('public/text-covers/v1/' + id + '.svg', 'utf8')
    bytes += Buffer.byteLength(svg)
    assert.ok(styles.includes('.art-post-cover[data-template="' + id + '"] { --art-post-paper: ' + paper + '; --art-post-ink: ' + ink + '; }'))
    assert.match(svg, /viewBox="0 0 90 120"/)
    assert.doesNotMatch(svg, /<script|<text\b|<image\b|\bhref=|\bon[a-z]+=/i)
    const geometry = svg.match(/<g opacity="\.24">(.+)<\/g>/)?.[1]
    assert.ok(geometry)
    signatures.add(geometry)
    const contrast = [luminance(paper), luminance(ink)].sort((a, b) => b - a)
    assert.ok((contrast[0] + .05) / (contrast[1] + .05) >= 7)
  }
  assert.equal(signatures.size, 30)
  assert.ok(bytes < 32 * 1024)
})

test('music artwork upgrades existing slots and preserves stable, balanced allocation', () => {
  const families: Record<string, number> = {}
  for (const [, family] of TEXT_COVER_V2) families[family] = (families[family] ?? 0) + 1
  assert.deepEqual(families, { vinyl:6, cd:5, cassette:4, sleeve:4, wave:3, ticket:2, stylus:2, score:2, stage:2 })
  assert.equal(new Set(TEXT_COVER_V2.map(([id]) => id)).size, 30)
  const sizes = new Map<string, number>()
  for (let i = 0; i < 3000; i++) {
    const id = 'historical-' + i
    const slot = TEXT_COVER_V1.findIndex((entry) => entry === textCoverForPost(id, 1))
    assert.equal(textCoverForPost(id), TEXT_COVER_V2[slot])
    const [template] = textCoverForPost(id)
    sizes.set(template, (sizes.get(template) ?? 0) + 1)
  }
  assert.equal(sizes.size, 30)
  assert.ok([...sizes.values()].every((count) => count >= 65 && count <= 140))
  const signatures = new Set<string>()
  const styles = readFileSync('app/globals.css', 'utf8')
  let total = 0
  for (const [id, , paper, ink] of TEXT_COVER_V2) {
    const svg = readFileSync('public/text-covers/v2/' + id + '.svg', 'utf8')
    assert.match(svg, /viewBox="0 0 360 480"/)
    assert.doesNotMatch(svg, /<script|<text\b|<image\b|\bhref=|\bon[a-z]+=/i)
    assert.ok(styles.includes('data-template="' + id + '"] { --art-post-paper: ' + paper + '; --art-post-ink: ' + ink))
    assert.ok(svg.length < 20000)
    total += svg.length
    signatures.add(svg.replace(/#[0-9a-f]{3,8}/gi, '#').replace(/<path d="[^"]+" opacity=".16"[^>]+>/g, ''))
  }
  assert.equal(signatures.size, 30)
  assert.ok(total < 185000)
})
