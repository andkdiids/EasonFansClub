import { resolveCdDeliveryOrigin } from './angel-gift-cd-origin'

export const webAccountCookieName = '__Host-ecfc-web-accounts'
// Non-credential marker retained across logout-all. Blocks old untagged tabs
// from silently using a later login in the same browser.
export const webAccountFenceCookieName='__Host-ecfc-web-account-fence'
export function webAccountFenceCookieOptions(){return {secure:true,httpOnly:true,sameSite:'lax' as const,path:'/',maxAge:400*86400}}
const day = 86_400
const productionOrigins = new Set(['https://ecfc.fans', 'https://www.ecfc.fans'])

function bounded(value: string | undefined, fallback: number, maximum: number) {
  if (!value || !/^[1-9][0-9]{0,8}$/.test(value)) return fallback
  const parsed = Number(value)
  return parsed <= maximum ? parsed : fallback
}

export function webAccountPolicy(env: Readonly<Record<string, string | undefined>> = process.env) {
  const memberSeconds = bounded(env.WEB_ACCOUNT_MEMBER_SECONDS, 30 * day, 90 * day)
  const adminSeconds = Math.min(memberSeconds, bounded(env.WEB_ACCOUNT_ADMIN_SECONDS, day, 30 * day))
  return { enabled: env.WEB_MULTI_ACCOUNT_V1 === '1', maxSlots: bounded(env.WEB_ACCOUNT_MAX_SLOTS, 5, 20), memberSeconds, adminSeconds }
}

export const webAccountBrowserLifetimeSeconds = 400 * day
export function webAccountRenewalPolicy(env: Readonly<Record<string,string|undefined>>=process.env) {
  const {memberSeconds}=webAccountPolicy(env)
  // Browser metadata has a bounded lifetime separate from each credential.
  // A current member can renew only up to the original authentication horizon.
  const absoluteSeconds=Math.max(memberSeconds,bounded(env.WEB_ACCOUNT_MEMBER_ABSOLUTE_SECONDS,90*day,90*day))
  return {memberSeconds,absoluteSeconds,renewWithinSeconds:Math.max(1,Math.floor(memberSeconds/2)),retentionSeconds:90*day,browserSeconds:webAccountBrowserLifetimeSeconds}
}

/** Scope each browser container to the exact site that issued the host-only secure cookie. */
export function webAccountCookieOptions(expiresAt: Date, now = new Date()) {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000))
  if (!Number.isFinite(maxAge) || maxAge > webAccountBrowserLifetimeSeconds) throw new RangeError('Invalid Web account cookie expiry')
  return { secure: true, httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge, expires: expiresAt }
}

/** Web-only mutations: reject cross-origin, no-origin, native/Bearer and mixed authority. */
export function sameOriginWebAccountMutation(request: Request, development = false) {
  if (request.method !== 'POST' || request.headers.has('authorization')) return false
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin') return false
  const signal = request.headers.get('origin') ?? request.headers.get('referer')
  if (!signal) return false
  try {
    const source = new URL(signal)
    const target = new URL(request.url)
    const forwardedHost = request.headers.get('x-forwarded-host')
    const forwardedProto = request.headers.get('x-forwarded-proto')
    // Use the ingress Host and protocol, not a user-supplied Origin or a
    // forwarded alias. Production Next can canonicalize Request.url to its
    // exact HTTPS loopback listener; this is the same verified CDN boundary.
    if (productionOrigins.has(source.origin)) {
      const boundary=resolveCdDeliveryOrigin(request,{production:true,port:process.env.PORT??'3000'})
      return boundary?.siteOrigin===source.origin
    }
    if(!development||!['localhost','127.0.0.1'].includes(source.hostname)||!['http:','https:'].includes(source.protocol))return false
    // Next's dev router may canonicalize the local absolute Request URL.
    // Accept the exact same loopback Host/protocol supplied to the custom
    // server, not another localhost port or any non-loopback address.
    const localHost=forwardedHost??request.headers.get('host')
    const protocol=forwardedProto??target.protocol.slice(0,-1)
    return source.origin===target.origin||Boolean(localHost&&['http','https'].includes(protocol)&&source.origin===protocol+'://'+localHost)
  } catch {
    return false
  }
}
