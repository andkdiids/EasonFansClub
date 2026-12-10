import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearPublicBadgeEquipment, observeFreshPublicBadgeEquipment, PUBLIC_EQUIPMENT_WARM_TTL_MS,
  rememberPublicBadgeEquipment, restoreWarmPublicBadgeEquipment,
} from '../lib/public-badge-equipment-memory'
import type { EquippedBadgeView } from '../lib/badge-types'

function badge(id: string, expiresAt?: string): EquippedBadgeView {
  return { id, name: id, imageUrl: null, effectType: 'NONE', nicknameEffect: 'NONE', nicknameColor: null,
    nicknameGradientStart: null, nicknameGradientEnd: null, expiresAt }
}
test('only an older explicitly scoped warm snapshot can receive one public projection', () => {
  clearPublicBadgeEquipment()
  const now = Date.parse('2026-12-01T00:00:00Z')
  rememberPublicBadgeEquipment('known-viewer', 1696, [badge('public'), badge('expires', new Date(now + 100).toISOString())], now)
  assert.deepEqual(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now - 100, now + 101)?.map((item) => item.id), ['public'])
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 2000, now - 100, now + 101), undefined)
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now + 1, now + 101), undefined)
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, undefined, now + 101), undefined)
  assert.equal(restoreWarmPublicBadgeEquipment('other-viewer', 1696, now - 100, now + 101), undefined)
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now - 100, now + 101), undefined)
})
test('fresh matching API observation, cache clear and TTL cannot resurrect stale projections', () => {
  const now = Date.parse('2026-12-01T00:00:00Z')
  const remember = () => rememberPublicBadgeEquipment('known-viewer', 1696, [badge('public')], now)
  remember()
  observeFreshPublicBadgeEquipment('known-viewer', [1696], now - 1)
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now - 5, now + 1)?.length, 1)
  observeFreshPublicBadgeEquipment('known-viewer', [1696], now + 1)
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now - 5, now + 2), undefined)
  remember()
  clearPublicBadgeEquipment()
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now - 5, now + 2), undefined)
  remember()
  assert.equal(restoreWarmPublicBadgeEquipment('known-viewer', 1696, now - 5, now + PUBLIC_EQUIPMENT_WARM_TTL_MS), undefined)
})
