import { DEFAULT_MEDIA_PUBLIC_BASE_URL, getMediaPublicBaseUrl, PUBLIC_COS_HOST } from './media-url'

const KEY = /^badges\/(?:[a-zA-Z0-9_-]{1,96}\/){0,2}[a-zA-Z0-9_-]{1,128}\.(?:apng|png|webp|gif|jpg|jpeg)$/i

export function isPublicBadgeKey(key: string) {
  return key.length <= 280 && KEY.test(key)
}

/** Select only the existing badge-art namespace; never proxy caller URLs. */
export function getPublicBadgeObjectKey(imageUrl: string | null | undefined) {
  if (!imageUrl) return null
  let path: string | undefined
  try {
    const url = new URL(imageUrl, 'https://local.invalid')
    if (url.search || url.hash || url.username || url.password) return null
    if (url.origin === 'https://local.invalid' && /^\/cos(?:-files)?\//.test(url.pathname)) {
      path = url.pathname.replace(/^\/cos(?:-files)?\//, '')
    } else if (url.origin === 'https://' + PUBLIC_COS_HOST) {
      path = url.pathname.slice(1)
    } else {
      for (const source of new Set([DEFAULT_MEDIA_PUBLIC_BASE_URL, getMediaPublicBaseUrl()])) {
        const base = new URL(source)
        const prefix = base.pathname.replace(/\/$/, '') + '/'
        if (url.origin === base.origin && url.pathname.startsWith(prefix)) {
          path = url.pathname.slice(prefix.length)
          break
        }
      }
    }
  } catch {
    return null
  }
  return path && isPublicBadgeKey(path) ? path : null
}

export function getBadgeStaticUrl(imageUrl: string | null | undefined) {
  const key = getPublicBadgeObjectKey(imageUrl)
  return key ? '/api/badge-static?key=' + encodeURIComponent(key) : null
}
