import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { fitMuseumBadgeRelief, museumFrameDamping } from '../lib/badge-museum-foil'
import { getMuseumFoilMask } from '../lib/badge-museum-foil-registry'

test('thin relief keeps every artwork corner above the card in both axes and still allows independent motion', () => {
  for (const cardWidth of [132, 180, 260, 322]) {
    const half = Math.round(cardWidth * .82) / 2
    for (let pitch = -11; pitch <= 11; pitch++) for (let yaw = -13; yaw <= 13; yaw++) {
      const fitted = fitMuseumBadgeRelief({ pitch, yaw }, half * 2, half * 2, cardWidth)
      const xAngle = fitted.pitch * Math.PI / 180, yAngle = fitted.yaw * Math.PI / 180
      for (const x of [-half, half]) for (const y of [-half, half]) {
        const z = fitted.depth - Math.sin(yAngle) * x + Math.cos(yAngle) * Math.sin(xAngle) * y
        assert.ok(z >= 2.5 - 1e-10, 'Art layer must clear the card')
      }
      assert.ok(fitted.depth <= 14)
      if (pitch) assert.equal(Math.sign(fitted.pitch), Math.sign(pitch))
      if (yaw) assert.equal(Math.sign(fitted.yaw), Math.sign(yaw))
    }
  }
})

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
  assert.match(hall, /grayscale=\{!obtained \|\| badge\.isGrayed\}/)
  assert.match(hall, /museumPreview=\{selected\.status !== 'HIDDEN' && !selected\.isGrayed && selected\.imageUrl/)
  assert.doesNotMatch(badgeImage, /BadgeMuseumPreview|createMuseumFoil/)
  const shader = readFileSync('lib/badge-museum-foil.ts', 'utf8')
  assert.match(shader, /texture2D\(uCardMask, cardUv\)/)
  assert.match(shader, /max\(fallback,grayscale\*uMaskPresent\) \* art\.a/)
  assert.match(shader, /float sheen = \.28 \+ \.36\*relief \+ \.22\*grain/)
  assert.match(shader, /float darkSupport = \.32\*\(1\.-smoothstep\(\.07,\.29,value\)\)/)
  assert.match(shader, /float bodyCore = max\(uMaskPresent,darkSupport\) \* exp\(-155\.\*distanceToBand\*distanceToBand\)/)
  assert.match(shader, /return power \* art\.a \* min\(\.82,bodyLight\)/)
})


test('pointer release and cancellation return both layers to center before handoff', () => {
  const source = readFileSync('components/BadgeMuseumPreview.tsx', 'utf8')
  assert.match(source, /onPointerUp=\{end\} onPointerCancel=\{end\} onLostPointerCapture=\{end\}/)
  const release = source.slice(source.indexOf('  function end('), source.indexOf('  return <figure'))
  assert.match(release, /origin.current=null[^]*target.current=center[^]*returningFromDrag.current=true[^]*redraw\(\)/)
  assert.match(source, /else returningFromDrag.current=false/)
  assert.match(source, /inputUntil.current \|\| returningFromDrag.current \|\| less.current/)
})

test('the raised artwork and plate each render their own foil and the preview needs no mode controls', () => {
  const source = readFileSync('components/BadgeMuseumPreview.tsx', 'utf8')
  const styles = readFileSync('components/badgeMuseumPreview.module.css', 'utf8')
  assert.match(source, /<canvas ref=\{cardCanvas\}/)
  assert.match(source, /<canvas ref=\{artCanvas\}/)
  assert.match(source, /className=\{styles\.cardTitle\} aria-hidden="true">私家E院/)
  assert.match(source, /className=\{styles\.cardCaption\} aria-hidden="true"><strong>\{name\}/)
  assert.match(source, /const stillUrl = detailPoster \?\? imageUrl/)
  assert.match(source, /<img src=\{stillUrl\} alt=\{name\}/)
  assert.match(styles, /museum-signature-brand\.woff2/)
  assert.match(styles, /museum-signature-name\.woff2/)
  assert.doesNotMatch(source, /<button|恢复正面|查看原图|>勋章展览馆<|展览馆藏品|<figcaption/)
  assert.match(styles, /\.artArea\{transform:translateZ\(/)
  assert.match(styles, /\.scene\{[^}]*transform-style:preserve-3d/)
  assert.ok(source.includes("void requestSensorOnce()"), "a tap can request the same sensor permission")
  assert.ok(source.includes("if(!movedSinceDown.current)onBareTap?.()"), "manual rotation never invokes the CD tap action")
  assert.match(source, /const badgePose = useRef<FoilPose>/)
  assert.match(source, /badge\.current\?\.render\(lightPose,/)
  assert.match(styles, /rotateY\(var\(--badge-yaw,0deg\)\)/)
  assert.match(source, /document\.hidden \|\| drag\.current \|\| performance\.now\(\)<inputUntil\.current/)
})

test('museum damping preserves the same time constant at 60, 90 and 120 Hz without throttling', () => {
  for (const reference of [.29, .17, .37]) {
    const at = (hz: number) => {
      let remaining = 1
      for (let frame = 0; frame < hz; frame++) remaining *= 1 - museumFrameDamping(reference, 1000 / hz)
      return remaining
    }
    assert.ok(Math.abs(museumFrameDamping(reference, 1000 / 60) - reference) < 1e-12)
    assert.ok(Math.abs(at(60) - at(90)) < 1e-12)
    assert.ok(Math.abs(at(60) - at(120)) < 1e-12)
    assert.equal(museumFrameDamping(reference, 0), 0)
    assert.ok(museumFrameDamping(reference, 1000 / 120) > 0)
  }
})
