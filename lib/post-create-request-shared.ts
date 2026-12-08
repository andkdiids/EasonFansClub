export function postCreateRequestHashInput(authorId: string, key: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) return null
  return JSON.stringify(['ecfc.post.create.v1', authorId, key.toLowerCase()])
}

export function postIdFromCreateHash(hash: string) {
  return 'cp' + hash.slice(0, 23)
}

// Read-only browser equivalent of the server's existing idempotent post ID.
export async function previewPostIdForCreateRequest(authorId: string, key: string, crypto = globalThis.crypto) {
  const material = postCreateRequestHashInput(authorId, key)
  if (!material || !crypto?.subtle) return null
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material)))
  return postIdFromCreateHash(Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''))
}
