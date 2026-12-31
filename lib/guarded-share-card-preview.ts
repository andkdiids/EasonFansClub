import { SHARE_CARD_WIDTH } from '@/lib/share-card'

const MAX_GUARDED_PNG_BYTES = 8 * 1024 * 1024
const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10]

/** Guarded video cards are application images, not anonymous CDN objects.
 * Rebase only the exact same public post route to the document's own origin,
 * preserving the current account view without putting it in an image URL.
 */
export function guardedVideoShareCardPath(value: string, postId: string | undefined, hash: unknown): string | null {
  const url = new URL(value)
  if (!url.searchParams.has('video-card')) return null
  if (!postId || !/^[a-zA-Z0-9_-]{1,191}$/.test(postId)
    || url.protocol !== 'https:' || !['ecfc.fans', 'www.ecfc.fans'].includes(url.hostname)
    || url.username || url.password || url.port || url.hash
    || url.pathname !== '/api/posts/' + encodeURIComponent(postId) + '/share-card'
    || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)
    || url.search !== '?video-card=' + hash) {
    throw new Error('VIDEO_SHARE_CARD_URL_INVALID')
  }
  return url.pathname + url.search
}

export async function fetchGuardedVideoShareCardPng(path: string, height: number, request: typeof fetch = fetch): Promise<Blob> {
  if (!/^\/api\/posts\/[a-zA-Z0-9_-]{1,191}\/share-card\?video-card=[a-f0-9]{64}$/.test(path)) throw new Error('VIDEO_SHARE_CARD_URL_INVALID')
  if (!Number.isSafeInteger(height) || height <= 0) throw new Error('VIDEO_SHARE_CARD_DIMENSIONS_INVALID')
  const response = await request(path, {
    method: 'GET', credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { Accept: 'image/png' },
  })
  if (!response.ok) throw new Error('VIDEO_SHARE_CARD_HTTP_' + response.status)
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/png') throw new Error('VIDEO_SHARE_CARD_MIME_INVALID')
  const length = response.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_GUARDED_PNG_BYTES || Number(length) < 24)) throw new Error('VIDEO_SHARE_CARD_SIZE_INVALID')
  const blob = await response.blob()
  if (blob.size < 24 || blob.size > MAX_GUARDED_PNG_BYTES || (length !== null && blob.size !== Number(length))) throw new Error('VIDEO_SHARE_CARD_SIZE_INVALID')
  const bytes = new Uint8Array(await blob.slice(0, 24).arrayBuffer())
  const dimensions = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!PNG_MAGIC.every((byte, index) => bytes[index] === byte)
    || dimensions.getUint32(8) !== 13 || dimensions.getUint32(12) !== 0x49484452
    || dimensions.getUint32(16) !== SHARE_CARD_WIDTH || dimensions.getUint32(20) !== height) {
    throw new Error('VIDEO_SHARE_CARD_PNG_INVALID')
  }
  // Preserve the server-produced bytes exactly, with portable PNG MIME.
  return blob.type === 'image/png' ? blob : blob.slice(0, blob.size, 'image/png')
}
