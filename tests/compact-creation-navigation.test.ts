import assert from 'node:assert/strict'
import test from 'node:test'
import { isAppNavigationActive } from '../components/layout/navigation'
import { NAVIGATION_REGISTRY } from '../lib/navigation-registry'
import {
  applyEcenterShortcutPreferences,
  getVisibleEcenterFeatures,
  mergeEcenterFeatureSettings,
  reorderEcenterFeatures,
  setEcenterFeatureHidden,
  validateEcenterShortcutPreferences,
} from '../lib/ecenter-features'

const relevant = ['ACTIVITY_CENTER', 'STUDIO', 'NOTIFICATIONS', 'STICKERS', 'FEEDBACK']
const base = mergeEcenterFeatureSettings().filter((entry) => relevant.includes(entry.featureKey))
const keys = (features: typeof base) => features.map(({ featureKey }) => featureKey)
const prefs = (features: typeof base) => features.map(({ featureKey, sortOrder, hidden }) => ({ itemKey: featureKey, sortOrder, hidden }))

test('market retains its established default before studio without changing the registry array', () => {
  const order = keys(base)
  const withoutMarket = order.filter((key) => key !== 'STICKERS')
  const idx = withoutMarket.indexOf('STUDIO')
  assert.deepEqual(keys(applyEcenterShortcutPreferences(base)), [
    ...withoutMarket.slice(0, idx), 'STICKERS', ...withoutMarket.slice(idx),
  ])
  assert.deepEqual(keys(base), order)
})

test('market arrows survive preference serialization and readback outside the default pin', () => {
  const defaults = applyEcenterShortcutPreferences(base)
  const rank = defaults.findIndex((item) => item.featureKey === 'STICKERS')
  for (const targetIndex of [rank - 1, rank + 1]) {
    const changed = reorderEcenterFeatures(defaults, 'STICKERS', targetIndex)
    const validation = validateEcenterShortcutPreferences(prefs(changed))
    assert.ok('preferences' in validation)
    assert.equal(changed[targetIndex]?.featureKey, 'STICKERS')
    assert.deepEqual(keys(applyEcenterShortcutPreferences(base, validation.preferences)), keys(changed))
  }
})

test('market hide, restore and reset preserve expected visibility and position', () => {
  const defaults = applyEcenterShortcutPreferences(base)
  const moved = reorderEcenterFeatures(defaults, 'STICKERS', 0)
  const hidden = setEcenterFeatureHidden(moved, 'STICKERS', true)
  assert.equal(getVisibleEcenterFeatures(base, prefs(hidden)).some((item) => item.featureKey === 'STICKERS'), false)
  const restored = setEcenterFeatureHidden(applyEcenterShortcutPreferences(base, prefs(hidden)), 'STICKERS', false)
  assert.equal(getVisibleEcenterFeatures(base, prefs(restored))[0]?.featureKey, 'STICKERS')
  assert.deepEqual(keys(applyEcenterShortcutPreferences(base, [])), keys(defaults))
})

test('market and studio preserve the existing nested routes and editable shortcuts', () => {
  const market = NAVIGATION_REGISTRY.find((item) => item.featureKey === 'STICKERS')!
  const studio = NAVIGATION_REGISTRY.find((item) => item.featureKey === 'STUDIO')!
  assert.equal(market.editable && market.showInQuickNavigation, true)
  assert.equal(market.sidebarSection, 'primary')
  assert.equal(studio.editable && studio.showInQuickNavigation, true)
  assert.equal(isAppNavigationActive('/market/my', market), true)
  assert.equal(isAppNavigationActive('/studio/revenue', studio), true)
  assert.equal(isAppNavigationActive('/market/my', studio), false)
})
