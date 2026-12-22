import { SignJWT, jwtVerify } from 'jose'

/** Internal, short-lived Node-to-Edge admission proof. Not an account token. */
export const webAccountAdmissionHeader = 'x-ecfc-internal-web-account-admission'
const issuer = 'ecfc-web-account-ingress-v1'
const audience = 'ecfc-verified-edge-admission-v1'
const encoder = new TextEncoder()
const maxAgeSeconds = 15

type Admission = Readonly<{ method: string; pathname: string; cookie: string }>

function signingKey(secret?: string) {
  if (!secret || secret === 'dev-secret-change-before-production') return null
  return encoder.encode('ecfc:internal:edge-account-admission:v1:' + secret)
}

async function cookieFingerprint(cookie: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode('ecfc:edge-admission-cookie:v1:' + cookie))
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('')
}

/** Fail closed for missing or noncanonical paths. Never contain a UID or raw cookie. */
function validAdmission(input: Admission) {
  return /^[A-Z]{3,8}$/.test(input.method) && input.pathname.startsWith('/') &&
    !input.pathname.startsWith('//') && !/[%\\?#\u0000-\u0020]/.test(input.pathname) &&
    !input.pathname.split('/').some((part) => part === '.' || part === '..') &&
    /^[A-Za-z0-9_-]{43}$/.test(input.cookie)
}

export async function issueWebAccountEdgeAdmission(input: Admission, secret?: string) {
  const key = signingKey(secret)
  if (!key || !validAdmission(input)) return null
  return new SignJWT({ method: input.method, path: input.pathname, cookieHash: await cookieFingerprint(input.cookie) })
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
      payload.method === input.method && payload.path === input.pathname &&
      payload.cookieHash === await cookieFingerprint(input.cookie)
  } catch { return false }
}