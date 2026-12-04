import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { getMuseumFoilMask } from '../lib/badge-museum-foil-registry'

const shunSource = 'https://media.ecfc.fans/media/badges/cmrdg98zx0000tqzczojza8iy/21b8b448-35ab-4b7e-a354-d19e6916be67.png'

test('the museum foil registry applies only to the exact reviewed artwork, never a replacement or unrelated host', () => {
  assert.equal(getMuseumFoilMask(shunSource), '/badge-foil/shun-mask.png')
  assert.equal(getMuseumFoilMask(shunSource + '?imageVariant=small'), undefined)
  assert.equal(getMuseumFoilMask(shunSource.replace('media.ecfc.fans', 'other.example')), undefined)
  assert.equal(getMuseumFoilMask(shunSource.replace('.png', '-new.png')), undefined)
})

test('the four checked-in foil masks are independent grayscale overlays with unpainted transparent regions', async () => {
  const paths = readdirSync('public/badge-foil').filter(item => item.endsWith('-mask.png'))
  assert.equal(paths.length, 4)
  const dimensions = new Set<string>()
  for (const file of paths) {
    const { data, info } = await sharp('public/badge-foil/' + file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    dimensions.add(info.width + 'x' + info.height)
    let marked = 0
    let intermediate = 0
    let clear = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) assert.fail('Non-grayscale mask: ' + file)
      if (!data[i + 3]) {
        assert.equal(data[i], 0)
        clear++
      } else if (data[i]) {
        marked++
        if (data[i] < 250) intermediate++
      }
    }
    const scale = info.width * info.height
    assert.ok(marked > scale * .004 && marked < scale * .12, file + ' must be selectively gilded')
    assert.ok(intermediate > 100 && clear > 100, file + ' must include varying intensity and transparent space')
  }
  assert.equal(dimensions.size, paths.length)
})

test('the collection card preview never becomes the global badge image or changes museum API rules', () => {
  const hall = readFileSync('components/BadgeExhibitionHall.tsx', 'utf8')
  const badgeImage = readFileSync('components/UserDisplayName.tsx', 'utf8')
  assert.match(hall, /museumPreview=\{selected\.status !== 'HIDDEN' && !selected\.isGrayed && selected\.imageUrl/)
  assert.doesNotMatch(badgeImage, /BadgeMuseumPreview|createMuseumFoil/)
  const shader = readFileSync('lib/badge-museum-foil.ts', 'utf8')
  assert.match(shader, /texture2D\(uCardMask, cardUv\)/)
  assert.match(shader, /mix\(fallback,grayscale,uMaskPresent\) \* art\.a/)
})
