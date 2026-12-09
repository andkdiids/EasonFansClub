import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import {
  beijingDecorationTime, decorationAvailability, defaultDecorationPreference, parseDecorationPack,
  parseDecorationPreferenceInput, resolveDecorationPack, toPublicDecorationPack,
  type DecorationPack, type DecorationPreference,
} from '../lib/site-decoration'
import { normalizeDecorationImage } from '../lib/site-decoration-upload'

const pack: DecorationPack = {
  id: 'christmas', revision: 1, name: '圣诞装扮', description: '', coverAssetId: 'christmas-cover',
  status: 'PUBLISHED', startsAt: '2026-12-09T00:00:00.000Z', endsAt: '2026-12-31T16:00:00.000Z',
  eligibility: { type: 'ALLOWLIST', userIds: ['user-a'] }, endBehavior: 'CONTINUE',
  slots: { 'desktop-logo': [{
    assetId: 'christmas-holly', width: 50, height: 40, scale: 1, x: 1, y: 1, opacity: .95,
    layer: 'EDGE', animation: 'NONE', devices: ['DESKTOP'], schemes: ['DAY', 'MIDNIGHT'], category: 'NAV',
  }] },
}
const active = '2026-12-12T00:00:00.000Z'
const ended = '2026-12-31T16:00:00.000Z'
const chosen: DecorationPreference = { ...defaultDecorationPreference, mode: 'PACK', packId: pack.id, selectedAt: active }
const resolve = (preference = defaultDecorationPreference, now = active, packs = [pack], ids = [pack.id]) =>
  resolveDecorationPack({ preference, now, packs, eligibleIds: new Set(ids), defaultPackId: pack.id })

test('Beijing windows are start-inclusive / end-exclusive, including the full final minute', () => {
  assert.equal(beijingDecorationTime('2027-01-01T00:00'), ended)
  assert.equal(beijingDecorationTime('2026-02-31T01:00'), undefined)
  assert.equal(decorationAvailability(pack, pack.startsAt), 'ACTIVE')
  assert.equal(decorationAvailability(pack, '2026-12-31T15:59:59.999Z'), 'ACTIVE')
  assert.equal(decorationAvailability(pack, ended), 'ENDED')
})

test('explicit classic wins over eligible defaults, while AUTO is limited to current eligible publication', () => {
  assert.equal(resolve()?.id, pack.id)
  assert.equal(resolve({ ...defaultDecorationPreference, mode: 'CLASSIC' }), null)
  assert.equal(resolve(defaultDecorationPreference, active, [pack], []), null)
  assert.equal(resolve(defaultDecorationPreference, active, [{ ...pack, status: 'DRAFT' }]), null)
  assert.equal(resolve(defaultDecorationPreference, ended), null)
  assert.equal(resolve(defaultDecorationPreference, '2026-12-01T00:00:00.000Z'), null)
})

test('continuation requires real in-window selection; revocation and unlisting still win', () => {
  assert.equal(resolve(chosen, ended)?.id, pack.id)
  assert.equal(resolve({ ...chosen, selectedAt: ended }, ended), null)
  assert.equal(resolve(chosen, ended, [{ ...pack, status: 'UNLISTED' }]), null)
  assert.equal(resolve(chosen, ended, [pack], []), null)
  assert.equal(resolve(chosen, ended, [{ ...pack, endBehavior: 'CLASSIC' }]), null)
})

test('PREVIOUS restores an earlier eligible selection, without recursive history or default leakage', () => {
  const other: DecorationPack = { ...pack, id: 'earlier', endsAt: '2027-01-31T16:00:00.000Z' }
  const packs = [{ ...pack, endBehavior: 'PREVIOUS' as const }, other]
  const pref = { ...chosen, previous: { mode: 'PACK' as const, packId: other.id, selectedAt: active } }
  assert.equal(resolve(pref, ended, packs, [pack.id, other.id])?.id, other.id)
  assert.equal(resolve(pref, ended, packs, [pack.id]), null)
})

test('validation bounds visual effects, rejects unknown asset/selector injection and strips private config', () => {
  assert.deepEqual(parseDecorationPack(pack), pack)
  const placement = pack.slots['desktop-logo']![0]
  assert.equal(parseDecorationPack({ ...pack, slots: { body: [placement] } }), undefined)
  assert.equal(parseDecorationPack({ ...pack, slots: { home: [{ ...placement, assetId: 'https://example.invalid/a.svg' }] } }), undefined)
  assert.equal(parseDecorationPack({ ...pack, slots: { 'desktop-logo': [{ ...placement, width: 400 }] } }), undefined)
  assert.equal(parseDecorationPack({ ...pack, slots: { home: [{ ...placement, animation: 'SNOW', category: 'SNOW' }] } }), undefined)
  assert.equal(parseDecorationPack({ ...pack, slots: { effect: [placement, placement] } }), undefined)
  assert.equal(Object.hasOwn(toPublicDecorationPack(pack), 'eligibility'), false)
  assert.deepEqual(parseDecorationPreferenceInput({ ...chosen, selectedAt: ended, previous: { mode: 'CLASSIC' } }), {
    mode: 'PACK', packId: pack.id, snow: true, lights: true, nav: true, density: 'STANDARD',
  })
})

test('official uploads are decoded as bounded single-frame alpha raster rather than trusting labels', async () => {
  const pixels = { create: { width: 20, height: 40, channels: 4 as const, background: { r: 246, g: 255, b: 240, alpha: .5 } } }
  const result = await normalizeDecorationImage(await sharp(pixels).png().toBuffer())
  assert.ok(result)
  assert.equal(result.width, 20)
  assert.equal(result.height, 40)
  const meta = await sharp(result.bytes).metadata()
  assert.equal(meta.format, 'webp')
  assert.equal(meta.hasAlpha, true)
  assert.equal(await normalizeDecorationImage(await sharp(pixels).jpeg().toBuffer()), undefined)
  assert.equal(await normalizeDecorationImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>')), undefined)
  assert.equal(await normalizeDecorationImage(await sharp({
    create: { ...pixels.create, width: 1601 },
  }).png().toBuffer()), undefined)
})
