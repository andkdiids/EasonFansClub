const key = Symbol.for('ecfc.disposable.qa-route-wait')
export const routeWaitStages = Object.freeze({
  notifications: Object.freeze(['auth', 'admin-permission', 'unread-summary-wall', 'response-sync']),
  forum: Object.freeze(['auth', 'params-sync', 'board-read-wall', 'selection-sync', 'tx-entry-wall', 'tx-count-wall',
    'pagination-sync', 'tx-find-many-wall', 'tx-settle-wall', 'admin-permission', 'badges-wall', 'response-sync']),
})

export function parseQaWaitMarker(raw, route) {
  if (raw === 'control') return {}
  // Match only the already-scored 13 slots, 20 waves, and route parity.
  const parts = /^(20|1[0-9]|[1-9]):(idle|mixed):(1[0-6]|[4-9])$/.exec(raw)
  if (!parts) return null
  const wave = Number(parts[1]), phase = parts[2], slot = Number(parts[3])
  if (route !== (slot % 2 ? 'forum' : 'notifications')) return null
  return {wave,phase,slot}
}

// On normal runtimes, return before reading request headers or timing anything.
export function startQaRouteWait(request, route) {
  const sink = globalThis[key]
  if (typeof sink !== 'function' || !Object.hasOwn(routeWaitStages, route)) return
  const marker = parseQaWaitMarker(request.headers.get('x-qa-route-wait'), route)
  if (!marker) return
  const startEpochMs = Date.now()
  const start = performance.now()
  let last = start, index = 0
  const values = []
  return {
    mark(label) {
      // Only fixed, sequential stage names and durations reach the sink.
      if (routeWaitStages[route][index++] !== label) return
      const now = performance.now()
      values.push(now - last)
      last = now
    },
    finish() {
      if (values.length !== routeWaitStages[route].length || index !== values.length) return
      try { sink({ route, startEpochMs, totalMs:last-start, stageMs: values, ...marker }) } catch { /* observational only */ }
    },
  }
}
