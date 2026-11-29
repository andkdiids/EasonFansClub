// Unified client-safe UUID helper. All client code that needs a request /
// idempotency id MUST use createUUID() instead of touching crypto.randomUUID
// directly: older iOS WebViews (Safari < 15.4, iOS WeChat on iOS 14/15.0-15.3)
// do not expose crypto.randomUUID and would crash with a raw JS error.
//
// Generation chain (RFC 9562 compliant):
//   1. crypto.randomUUID() when the runtime provides it.
//   2. crypto.getRandomValues() bytes folded into a UUID v4 (version and
//      variant bits forced, crypto-quality randomness only).
//   3. Neither available -> createUUID throws UUIDGenerationError so the
//      caller can abort the business operation BEFORE any request is sent,
//      before any fee, attempt count or item is consumed. Weak pseudo-random
//      sources (time-based tokens, PRNGs, counters) are deliberately NOT used
//      as fallbacks: they are not cryptographically safe for request
//      idempotency ids.
//
// SSR-safe: the default argument only touches globalThis.crypto (available in
// Node 18+ and all browsers); window is never referenced.

export class UUIDGenerationError extends Error {
  constructor() {
    super('当前环境缺少安全随机能力，无法生成请求标识。')
    this.name = 'UUIDGenerationError'
  }
}

type SecureCrypto = {
  randomUUID?: () => string
  getRandomValues?: (array: Uint8Array) => Uint8Array
}

function uuidV4FromBytes(bytes: Uint8Array) {
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`
}

export function createUUID(cryptoApi: SecureCrypto | undefined = globalThis.crypto) {
  if (typeof cryptoApi?.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID()
    } catch {
      // Fall through to the getRandomValues path.
    }
  }

  const getRandomValues = cryptoApi?.getRandomValues
  if (typeof getRandomValues === 'function') {
    try {
      const bytes = getRandomValues.call(cryptoApi, new Uint8Array(16))
      if (bytes && bytes.length === 16) return uuidV4FromBytes(bytes)
    } catch {
      // Fall through to the failure branch.
    }
  }

  throw new UUIDGenerationError()
}
