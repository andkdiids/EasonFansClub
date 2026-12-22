import { SignJWT, jwtVerify } from 'jose'

/** Internal, short-lived Node-to-Edge admission proof. Not an account token. */
export const webAccountAdmissionHeader = 'x-ecfc-internal-web-account-admission'
const issuer = 'ecfc-web-account-ingress-v1'
const audience = 'ecfc-verified-edge-admission-v1'
const encoder = new TextEncoder()
const maxAgeSeconds = 15

type Admission = Readonly<{ method: string; pathname: string; cookie: string; kind?: 'asset'|'existing'|'existing-asset' }>

function signingKey(secret?: string) {
  if (!secret || secret === 'dev-secret-change-before-production') return null
  return encoder.encode('ecfc:internal:edge-account-admission:v1:' + secret)
}

async function cookieFingerprint(cookie: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode('ecfc:edge-admission-cookie:v1:' + cookie))
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('')
}

/** Accept percent-encoded UTF-8 slugs but reject ambiguous path traversal,
 * encoded separators, repeated decoding and control characters. */
export function isCanonicalWebAccountPath(pathname: string) {
  if (!pathname.startsWith('/') || pathname.length > 1024 || pathname.includes('//') || /[\\?#\u0000-\u0020]/.test(pathname)) return false
  try {
    // Reject alternative encodings of unreserved ASCII; route names have
    // one canonical representation and cannot disguise a reserved prefix.
    if ([...pathname.matchAll(/%([0-9a-f]{2})/gi)].some(match => /^[A-Za-z0-9._~-]$/.test(String.fromCharCode(parseInt(match[1], 16))))) return false
    return pathname.split('/').every(part => {
      const decoded = decodeURIComponent(part)
      return decoded !== '.' && decoded !== '..' && !/[%\\/\u0000-\u001f\u007f?#]/.test(decoded)
    }) && new URL('https://ecfc.fans' + pathname).pathname === pathname
  } catch { return false }
}

/** Fail closed for missing or noncanonical paths. Never contain a UID or raw cookie. */
function validAdmission(input: Admission) {
  return /^[A-Z]{3,8}$/.test(input.method) && isCanonicalWebAccountPath(input.pathname) &&
    (!['asset','existing-asset'].includes(input.kind??'') || ['GET','HEAD'].includes(input.method)) && /^[A-Za-z0-9_-]{43}$/.test(input.cookie)
}

export async function issueWebAccountEdgeAdmission(input: Admission, secret?: string) {
  const key = signingKey(secret)
  if (!key || !validAdmission(input)) return null
  return new SignJWT({ method: input.method, path: input.pathname, kind: input.kind ?? 'actor', cookieHash: await cookieFingerprint(input.cookie) })
    .setProtectedHeader({ alg: 'HS256', typ: 'ecfc-edge-admission+jwt' })
    .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(maxAgeSeconds + 's')
    .sign(key)
}

export async function verifyWebAccountEdgeAdmission(token: string | null, input: Admission, secret?: string) {
  const key = signingKey(secret)
  if (!key || !token || token.length > 2048 || !validAdmission(input)) return false
  try {
    const { payload, protectedHeader } = await jwtVerify(token, key, { algorithms: ['HS256'], issuer, audience, maxTokenAge: maxAgeSeconds })
    return protectedHeader.typ === 'ecfc-edge-admission+jwt' &&
      payload.method === input.method && payload.path === input.pathname && payload.kind === (input.kind ?? 'actor') &&
      payload.cookieHash === await cookieFingerprint(input.cookie)
  } catch { return false }
}