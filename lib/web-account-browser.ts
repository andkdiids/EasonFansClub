import { openWebAccountTabChannel } from './web-account-tab-channel'

export type BrowserAccountView = Readonly<{ containerId: string; generation: string }>
type LoginProof = Readonly<{ identifierType: 'phone' | 'email'; identifier: string; phoneCountry?: string; password: string }>

export type BrowserAccountAction =
  | { action: 'establish'; expectedUserId: string }
  | { action: 'switch' | 'remove'; slotId: string }
  | { action: 'add'; login: LoginProof }
  | { action: 'reverify'; slotId: string; login: LoginProof }
  | { action: 'logout-active' }
  | { action: 'logout-all'; confirmed: true }

const endpoint = '/api/auth/web-accounts'
const transitionChannel = 'ecfc:web-account-invalidation:v1'
const transitionNotice = 'account-view-changed'
const idFormat = /^[a-z0-9_-]{1,80}$/i
const validGeneration = /^[1-9][0-9]{0,9}$/
const mutationSuccess = new Set(['ESTABLISHED', 'SWITCHED', 'SAVED', 'REMOVED', 'LOGGED_OUT'])

export function readBrowserAccountView(value: unknown): BrowserAccountView | null {
  if (!value || typeof value !== 'object') return null
  const view = value as Partial<BrowserAccountView>
  if (typeof view.containerId !== 'string' || !idFormat.test(view.containerId)
    || typeof view.generation !== 'string' || !validGeneration.test(view.generation)
    || Number(view.generation) > 2_147_483_647) return null
  return Object.freeze({ containerId: view.containerId, generation: view.generation })
}

/** Bind a business request to the immutable view captured at the start of the interaction. */
export function accountViewHeaders(view: BrowserAccountView, initial?: HeadersInit) {
  const captured = readBrowserAccountView(view)
  if (!captured) throw new TypeError('Invalid Web account view')
  const headers = new Headers(initial)
  headers.set('x-ecfc-account-container', captured.containerId)
  headers.set('x-ecfc-account-generation', captured.generation)
  return headers
}

type TransportResult = Readonly<{ ok: boolean; code: string; data?: unknown }>

function outcome(response: Response, value: unknown): TransportResult {
  if (!value || typeof value !== 'object') return { ok: false, code: 'IDENTITY_UNAVAILABLE' }
  const reply = value as { ok?: unknown; code?: unknown; data?: unknown }
  if (typeof reply.code !== 'string' || !/^[A-Z_]{2,40}$/.test(reply.code)) return { ok: false, code: 'IDENTITY_UNAVAILABLE' }
  return { ok: response.ok && reply.ok === true, code: reply.code, data: reply.data }
}

export function createBrowserAccountTransport(send: typeof fetch = fetch) {
  let pending = false
  let invalidated = false
  return {
    async list(view?: BrowserAccountView): Promise<TransportResult> {
      try {
        const captured = readBrowserAccountView(view)
        if (view && !captured) return { ok: false, code: 'STALE_ACCOUNT_VIEW' }
        const res = await send(endpoint, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: captured ? accountViewHeaders(captured) : undefined })
        return outcome(res, await res.json())
      } catch { return { ok: false, code: 'IDENTITY_UNAVAILABLE' } }
    },

    async change(action: BrowserAccountAction, view?: BrowserAccountView): Promise<TransportResult> {
      if (pending) return { ok: false, code: 'IN_PROGRESS' }
      if (invalidated) return { ok: false, code: 'STALE_ACCOUNT_VIEW' }
      const captured = readBrowserAccountView(view)
      if (action.action !== 'establish' && !captured) return { ok: false, code: 'STALE_ACCOUNT_VIEW' }
      if (action.action === 'establish' && (captured || !idFormat.test(action.expectedUserId))) return { ok: false, code: 'STALE_ACCOUNT_VIEW' }
      pending = true
      const proof = action.action === 'add' || action.action === 'reverify' ? action.login : null
      const body = {
        action: action.action,
        ...(action.action === 'establish' ? { expectedUserId: action.expectedUserId } : {}),
        ...(captured ?? {}),
        ...('slotId' in action ? { slotId: action.slotId } : {}),
        ...(proof ? { identifierType: proof.identifierType, identifier: proof.identifier, phoneCountry: proof.phoneCountry, password: proof.password } : {}),
        ...(action.action === 'logout-all' ? { confirmed: action.confirmed } : {}),
      }
      try {
        const res = await send(endpoint, {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        const result = outcome(res, await res.json())
        if (res.status >= 500) {
          invalidated = true
          return { ok: false, code: 'OUTCOME_UNKNOWN' }
        }
        if ((result.ok && mutationSuccess.has(result.code)) || result.code === 'STALE_ACCOUNT_VIEW'
          || result.code === 'IDENTITY_UNAVAILABLE') invalidated = true
        // A successful HTTP envelope without a known transition is not proof
        // of an identity change. Reconcile server state before trying again.
        if (result.ok && !mutationSuccess.has(result.code)) {
          invalidated = true
          return { ok: false, code: 'OUTCOME_UNKNOWN' }
        }
        return result
      } catch {
        // The server may have committed a switch before transport failed.
        // Never silently replay the action or adopt a newly observed identity.
        invalidated = true
        return { ok: false, code: 'OUTCOME_UNKNOWN' }
      } finally { pending = false }
    },
  }
}

/** Cross-tab listeners only invalidate; always reacquire identity from the server. */
export function openBrowserAccountInvalidation(onInvalidate: () => void) {
  const channel = openWebAccountTabChannel(transitionChannel, (value) => {
    if (value === transitionNotice) onInvalidate()
  })
  return channel ? { notify: () => channel.post(transitionNotice), close: () => channel.close() } : null
}

/** Re-check only the pinned document identity, never fetch other account rows.
 * A network/temporary server failure is not a logout or an invalidation.
 */
export async function probeWebAccountDocument(
  identity: Readonly<{ ownerId: string; view: BrowserAccountView | null; legacyVersion?:string }>,
  send: typeof fetch = fetch,
): Promise<'current' | 'changed' | 'unknown'> {
  const view = readBrowserAccountView(identity.view)
  if ((identity.view && !view) || (!view && !idFormat.test(identity.ownerId))) return 'unknown'
  try {
    const response = await send(endpoint, {
      method: 'HEAD', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: view ? accountViewHeaders(view) : { 'x-ecfc-account-legacy-owner': identity.ownerId,...(identity.legacyVersion?{'x-ecfc-account-legacy-session':identity.legacyVersion}:{}) },
    })
    if (response.status === 204) return 'current'
    if (response.status === 401 || response.status === 409) return 'changed'
    return 'unknown'
  } catch { return 'unknown' }
}
/** Renewal is a bounded server-side write, never a re-login or identity switch. */
export async function renewBrowserAccount(view:BrowserAccountView,send:typeof fetch=fetch):Promise<'current'|'changed'|'unknown'>{
  const captured=readBrowserAccountView(view)
  if(!captured)return 'unknown'
  try{
    const result=await send(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:accountViewHeaders(captured,{'content-type':'application/json'}),body:JSON.stringify({action:'renew',...captured})})
    if(result.status===401||result.status===409)return 'changed'
    if(!result.ok)return 'unknown'
    const value=await result.json()
    return value?.ok===true&&['RENEWED','UNCHANGED'].includes(value.code)?'current':'unknown'
  }catch{return 'unknown'}
}
