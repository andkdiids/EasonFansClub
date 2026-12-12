import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bindForumPullRefresh } from '../lib/forum-pull-refresh'

function fixture() {
  const root = { locked: false, hasAttribute: (name: string) => name === 'data-app-scroll-lock' && root.locked }
  const view = Object.assign(new EventTarget(), { scrollY: 0 })
  const section = Object.assign(new EventTarget(), { ownerDocument: { defaultView: view, documentElement: root } })
  const changes: number[] = []
  let refreshes = 0
  const dispose = bindForumPullRefresh(section as unknown as HTMLElement, {
    updateDistance: distance => changes.push(distance),
    refresh: () => { refreshes++ },
  })
  function event(target: EventTarget, kind: string, y: number, id = 1, x = 40, cancelable = true) {
    const touch = { identifier: id, clientY: y, clientX: x }
    const e = Object.assign(new Event(kind, { cancelable }), {
      touches: /end|cancel/.test(kind) ? [] : [touch],
      changedTouches: [touch],
    })
    target.dispatchEvent(e)
    return e.defaultPrevented
  }
  return { root, view, section, changes, get refreshes() { return refreshes }, event, dispose }
}

test('only the rendered forum surface owns native pull-to-refresh listeners', () => {
  const source = readFileSync('components/ForumDiscoveryHome.tsx', 'utf8')
  assert.match(source, /<section ref=\{pullSurfaceRef\}[^>]*data-forum-discovery/)
  assert.match(source, /bindForumPullRefresh\(surface,/)
  assert.doesNotMatch(source, /window\.addEventListener\(['"]touch(?:start|move|end|cancel)['"]/)
  const f = fixture()
  f.event(f.view, 'touchstart', 100)
  assert.equal(f.event(f.view, 'touchmove', 190), false)
  f.event(f.view, 'touchend', 190)
  assert.deepEqual(f.changes, [])
  assert.equal(f.refreshes, 0)
})

test('a pull starting on the forum surface at the top still refreshes once', () => {
  const f = fixture()
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 107), false)
  assert.equal(f.event(f.section, 'touchmove', 220), true)
  f.event(f.section, 'touchend', 220)
  f.event(f.section, 'touchend', 220)
  assert.deepEqual(f.changes, [96, 0])
  assert.equal(f.refreshes, 1)
})

test('a frozen document may report scrollY=0, but must not take or finish a pull', () => {
  const f = fixture()
  f.root.locked = true
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 185), false)
  f.event(f.section, 'touchend', 185)
  assert.equal(f.refreshes, 0)
  f.root.locked = false
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 185), true)
  f.root.locked = true
  f.event(f.section, 'touchend', 185)
  assert.deepEqual(f.changes, [85, 0])
  assert.equal(f.refreshes, 0)
})

test('touchcancel, another touch, existing scroll position and disposal never refresh', () => {
  const f = fixture()
  f.view.scrollY = 120
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 200), false)
  f.view.scrollY = 0
  for (const ending of ['touchcancel', 'different-id']) {
    f.event(f.section, 'touchstart', 100)
    assert.equal(f.event(f.section, 'touchmove', 180), true)
    if (ending === 'touchcancel') f.event(f.section, ending, 180)
    else assert.equal(f.event(f.section, 'touchmove', 200, 2), false)
    f.event(f.section, 'touchend', 200)
  }
  f.dispose()
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 200), false)
  assert.equal(f.refreshes, 0)
})

test('an armed top pull refreshes on release even if browser scroll position shifts', () => {
  const f = fixture()
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 180), true)
  assert.ok(f.changes.at(-1)! >= 64)
  f.view.scrollY = 1
  f.event(f.section, 'touchend', 180)
  assert.equal(f.refreshes, 1)
  assert.equal(f.changes.at(-1), 0)
})

test('horizontal drags and a browser-owned noncancelable pull do not arm refresh', () => {
  const f = fixture()
  f.event(f.section, 'touchstart', 100)
  assert.equal(f.event(f.section, 'touchmove', 120, 1, 110), false)
  f.event(f.section, 'touchmove', 190)
  f.event(f.section, 'touchend', 190)
  f.event(f.section, 'touchstart', 100)
  f.event(f.section, 'touchmove', 185, 1, 40, false)
  f.event(f.section, 'touchend', 185)
  assert.deepEqual(f.changes, [])
  assert.equal(f.refreshes, 0)
})
