import { createUUID } from './utils/uuid'

/** Best-effort same-origin transient message transport for Web/PWA. A
 * storage pulse is a fallback only; no credentials or private data are stored. */
export function openWebAccountTabChannel(name: string, receive: (value: unknown) => void) {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(name)
      channel.onmessage = (event) => receive(event.data)
      return { post: (data: unknown) => { try { channel.postMessage(data); return true } catch { return false } }, close: () => channel.close() }
    } catch { /* restricted context, try storage pulses */ }
  }
  if (typeof window === 'undefined') return null
  const key = name + ':transient'
  try {
    const store = window.localStorage
    // Verify storage availability without reading any stored account data.
    const probe = key + ':probe:' + createUUID()
    store.setItem(probe, '1')
    store.removeItem(probe)
    const listen = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return
      try { receive(JSON.parse(event.newValue).value) } catch { /* invalid messages do not convey identity */ }
    }
    window.addEventListener('storage', listen)
    return {
      post: (value: unknown) => {
        try {
          store.setItem(key, JSON.stringify({ nonce: createUUID(), value }))
          store.removeItem(key)
          return true
        } catch { return false }
      },
      close: () => window.removeEventListener('storage', listen),
    }
  } catch { return null }
}