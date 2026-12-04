import assert from 'node:assert/strict'
import test from 'node:test'
import { isAppNavigationActive, marketBeforeStudio } from '../components/layout/navigation'
import { NAVIGATION_REGISTRY } from '../lib/navigation-registry'

test('market is immediately before studio without changing the order of other items', () => {
  const input = ['ACTIVITY_CENTER', 'STUDIO', 'NOTIFICATIONS', 'STICKERS', 'FEEDBACK'].map((featureKey) => ({ featureKey }))
  assert.deepEqual(marketBeforeStudio(input).map(({ featureKey }) => featureKey),
    ['ACTIVITY_CENTER', 'STICKERS', 'STUDIO', 'NOTIFICATIONS', 'FEEDBACK'])
  assert.equal(input[1].featureKey, 'STUDIO')
})

test('a hidden market or studio link is not reintroduced', () => {
  for (const only of ['STUDIO', 'STICKERS']) {
    const input = [{ featureKey: 'ACTIVITY_CENTER' }, { featureKey: only }]
    assert.equal(marketBeforeStudio(input), input)
  }
})

test('market and studio preserve the existing nested routes and editable shortcuts', () => {
  const market = NAVIGATION_REGISTRY.find((item) => item.featureKey === 'STICKERS')!
  const studio = NAVIGATION_REGISTRY.find((item) => item.featureKey === 'STUDIO')!
  assert.equal(market.editable && market.showInQuickNavigation, true)
  assert.equal(studio.editable && studio.showInQuickNavigation, true)
  assert.equal(isAppNavigationActive('/market/my', market), true)
  assert.equal(isAppNavigationActive('/studio/revenue', studio), true)
  assert.equal(isAppNavigationActive('/market/my', studio), false)
})
