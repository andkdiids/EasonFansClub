const key = Symbol.for('ecfc.disposable.qa-route-wait')
export const routeWaitStages = Object.freeze({
  notifications: Object.freeze(['auth', 'admin-permission', 'unread-summary-wall', 'response-sync']),
  forum: Object.freeze(['auth', 'params-sync', 'board-read-wall', 'selection-sync', 'tx-entry-wall', 'tx-count-wall',
    'pagination-sync', 'tx-find-many-wall', 'tx-settle-wall', 'admin-permission', 'badges-wall', 'response-sync']),
})

// On normal runtimes, return before reading request headers or timing anything.
export function startQaRouteWait(request, route) {
  const sink = globalThis[key]
  if (typeof sink !== 'function' || !Object.hasOwn(routeWaitStages, route)) return
  if (request.headers.get('x-qa-route-wait') !== 'control') return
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
      try { sink({ route, startEpochMs, totalMs:last-start, stageMs: values }) } catch { /* observational only */ }
    },
  }
}
