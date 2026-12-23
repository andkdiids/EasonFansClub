export function safeDocumentErrorDigest(digest: unknown) {
  return typeof digest === 'string' && /^[0-9a-f]{6,32}$/i.test(digest) ? digest.toLowerCase() : null
}

export function documentRecoveryReference(digest: unknown, pathname: string, now: Date) {
  const safe = safeDocumentErrorDigest(digest)
  if (safe) return 'E-' + safe
  const route = pathname === '/community' ? 'community' : pathname === '/welcome' ? 'welcome' : pathname === '/' ? 'root' : pathname === '/login' ? 'login' : 'page'
  return route + ' ' + now.toISOString()
}
