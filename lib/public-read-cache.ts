/**
 * Process-local reuse for a reviewed, viewer-independent public read.
 * No browser persistence, credentials, or permission/counter data.
 */
export function createPublicRead<T>(load: () => Promise<T>, {
  freshMs, maxAgeMs, now = Date.now,
}: { freshMs: number; maxAgeMs: number; now?: () => number }) {
  let entry: { data: T; loadedAt: number } | undefined
  let pending: Promise<T> | undefined
  function refresh() {
    if (pending) return pending
    const request = Promise.resolve().then(load)
    pending = request
    request.then((data) => {
      if (pending === request) { entry = { data, loadedAt: now() }; pending = undefined }
    }, () => {
      if (pending === request) pending = undefined
    })
    return request
  }
  return {
    read(): Promise<T> {
      if (entry) {
        const age = now() - entry.loadedAt
        if (age >= 0 && age < freshMs) return Promise.resolve(entry.data)
        if (age >= 0 && age < maxAgeMs) {
          void refresh()
          return Promise.resolve(entry.data)
        }
        entry = undefined
      }
      return refresh()
    },
    invalidate() { entry = undefined; pending = undefined },
  }
}
