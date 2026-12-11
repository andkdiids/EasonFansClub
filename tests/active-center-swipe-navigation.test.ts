import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { axis, indicator, preview, target, velocity } from '../components/gesture'

test('drag geometry follows one ready adjacent page and keeps cold and edge panes closed', () => {
  const seen = (index: number) => index !== 3
  assert.equal(axis(7, 8), 'pending')
  assert.equal(axis(39, 5), 'horizontal')
  assert.equal(axis(10, 32), 'vertical')
  for (const fraction of [0.25, 0.5, 0.75]) {
    assert.equal(preview(1, -320 * fraction, 320, 4, seen), 1 + fraction)
    assert.equal(preview(2, 320 * fraction, 320, 4, seen), 2 - fraction)
  }
  assert.equal(preview(2, -260, 320, 4, seen), 2)
  assert.equal(preview(0, 260, 320, 4, seen), 0)
  assert.equal(preview(2, 620, 320, 4, seen), 1)
})

test('selection settles from displacement or directional release speed, never across two tabs', () => {
  assert.equal(target(2, 2.15, 320, 0), 2)
  assert.equal(target(2, 2.40, 320, 0.6), 2)
  assert.equal(target(2, 2.60, 320, 0.6), 3)
  assert.equal(target(2, 2.10, 320, -0.72), 3)
  assert.equal(velocity([{x: 20, t: 30}, {x: 0, t: 50}], 51), -1)
  assert.equal(velocity([{x: 20, t: 30}, {x: 0, t: 50}], 200), 0)
  assert.deepEqual(indicator([{x: 0, width: 50}, {x: 50, width: 100}], 0.5), {x: 25, width: 75})
})

test('only the explicit authenticated preview bypasses reconciliation and does not warm the authoritative TTL', () => {
  const route = readFileSync('app/api/growth/route.ts', 'utf8')
  const service = readFileSync('lib/growth-tasks/service.ts', 'utf8')
  const panel = readFileSync('components/GrowthPanel.tsx', 'utf8')
  assert.match(route, /requireRequestUser\(request\)[\s\S]*if \(!guard.user\) return guard.response[\s\S]*getGrowthOverview\(guard.user.id/)
  assert.match(route, /get\('mode'\) === 'preview'/)
  assert.match(route, /private, no-store/)
  assert.match(service, /options.reconcile === false\s*\? \{ balance: 0, rewards: \[\] \}\s*: await resolveAndGrantWeeklyMilestones/)
  const speculative = panel.slice(panel.indexOf("void (async () => {\n      try {\n        const response = await fetch('/api/growth?mode=preview'"), panel.indexOf('return () => abort.abort()'))
  assert.match(speculative, /abort\.signal\.aborted \|\| !mountedRef.current \|\| revision !== cache.revision/)
  assert.doesNotMatch(speculative, /freshUntil\s*=|applyOverview\(|commitOverview\(/)
})
