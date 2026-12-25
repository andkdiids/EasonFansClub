import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import type { LegacyAccountActor } from './web-account-legacy-view'
import { authCookieName, authCookieDomain } from './auth-cookie'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebAccountActor, WebAccountRecoveryView, WebAccountDocumentAdmission } from './web-account-store'
import { parseWebAccountViewGeneration } from './web-account-session-fence'
import { sameOriginWebAccountMutation, webAccountCookieName, webAccountFenceCookieName } from './web-account-web-policy'
import { readWebAccountMediaReadView, stripWebAccountMediaReadView } from './web-account-media-view'
import type { WebAccountDocumentPaths } from './web-account-document-paths'
import { issueWebAccountEdgeAdmission, webAccountAdmissionHeader, isCanonicalWebAccountPath } from './web-account-edge-admission'

const contextKey = Symbol.for('ecfc.web-account.request-context.v1')
const shared = globalThis as typeof globalThis & { [contextKey]?: AsyncLocalStorage<Readonly<WebAccountActor>> }
const scope = shared[contextKey] ??= new AsyncLocalStorage<Readonly<WebAccountActor>>()
const recoveryKey = Symbol.for('ecfc.web-account.recovery-context.v1')
const recoveryShared = globalThis as typeof globalThis & { [recoveryKey]?: AsyncLocalStorage<WebAccountRecoveryView> }
const recoveryScope = recoveryShared[recoveryKey] ??= new AsyncLocalStorage<WebAccountRecoveryView>()
export const getWebAccountRecoveryView = () => recoveryScope.getStore()

export const getWebAccountRequestActor = () => scope.getStore()
const legacyKey = Symbol.for('ecfc.web-account.legacy-view-context.v1')
const legacyShared = globalThis as typeof globalThis & { [legacyKey]?: AsyncLocalStorage<LegacyAccountActor> }
const legacyScope = legacyShared[legacyKey] ??= new AsyncLocalStorage<LegacyAccountActor>()
export const getLegacyAccountRequestActor = () => legacyScope.getStore()

type Resolver = (handle: string) => Promise<WebAccountActor | null>
type Handler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>

export function webAccountCookieValues(cookieHeader?: string) { return namedCookieValues(cookieHeader, webAccountCookieName) }
export function legacyAccountCookieValues(cookieHeader?: string) { return namedCookieValues(cookieHeader, authCookieName) }
function namedCookieValues(cookieHeader: string | undefined, name: string) {
  return (cookieHeader ?? '').split(';').flatMap((entry) => {
    const trimmed = entry.trim()
    if (trimmed === name) return ['']
    if (!trimmed.startsWith(name + '=')) return []
    return [trimmed.slice(name.length + 1)]
  })
}

function finish(response: ServerResponse, status: number, code: string) {
  response.writeHead(status, {
    'cache-control': 'private, no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify({ ok: false, code }))
}

/** A temporary authority outage is not an expired account. Do not clear cookies
 * or admit an unverified actor. Only actual browser document navigations receive
 * a lightweight retry page; APIs/RSC/media keep their machine-readable 503.
 */
function unavailableDocument(response: ServerResponse) {
  response.writeHead(503, {
    'cache-control': 'private, no-store', 'retry-after': '3',
    'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  })
  response.end('<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>暂时无法连接</title><style>body{margin:0;background:#f5f5f5;color:#222;font:16px system-ui;display:grid;min-height:100dvh;place-items:center}main{padding:32px;max-width:360px}a{display:inline-block;padding:12px 20px;background:#164e63;color:white;text-decoration:none;border-radius:4px}@media(prefers-color-scheme:dark){body{background:#171717;color:#eee}}</style></head><body><main><h1>暂时无法连接</h1><p>当前登录验证服务繁忙，请稍后重试，无需重新登录。</p><a href="">重新加载</a></main></body></html>')
}

/** Exact, public build assets only; do not open dynamic image optimisation or any API. */
export function isAccountPublicBuildAsset(request: IncomingMessage) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  const path = request.url?.split('?')[0] ?? ''
  if (path.split('/').some((part) => part === '.' || part === '..')) return false
  if (/^\/_next\/static\/[A-Za-z0-9._/-]+$/.test(path) && !path.includes('//')) return true

  // Next emits literal or percent-encoded brackets for dynamic route chunks.
  // Recognize only complete parameter directory segments; never URL-decode.
  if (request.url !== path || !path.startsWith('/_next/static/chunks/app/') ||
      ['rsc', 'next-router-prefetch', 'next-router-state-tree', 'next-url', 'next-action'].some((name) => request.headers[name] !== undefined)) return false
  const segments = path.slice('/_next/static/chunks/app/'.length).split('/')
  if (!/^[A-Za-z0-9._-]+\.js$/.test(segments.pop() ?? '')) return false
  const dynamic = /^(?:\[[A-Za-z0-9_-]+\]|%5[bB][A-Za-z0-9_-]+%5[dD])$/
  return segments.some((part) => dynamic.test(part)) &&
    segments.every((part) => /^[A-Za-z0-9._-]+$/.test(part) || dynamic.test(part))
}

/** The only recovery document permitted without an active business actor.
 * Browser navigation headers narrow the route, but never authenticate it.
 * The Node ingress must resolve the actual opaque cookie before admission.
 */
export function isAccountSettingsDocument(request: IncomingMessage) {
  return request.url === '/settings/accounts' && hasFreshDocumentHeaders(request)
}

function hasFreshDocumentHeaders(request: IncomingMessage) {
  return request.method === 'GET' && request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document' &&
    typeof request.headers.accept === 'string' && request.headers.accept.split(',').some((value) => value.split(';')[0].trim().toLowerCase() === 'text/html') &&
    !['rsc', 'next-router-prefetch', 'next-router-state-tree', 'next-url', 'next-action', 'purpose', 'sec-purpose'].some((name) => request.headers[name] !== undefined)
}

/** Real navigations only, never RSC/prefetch/server actions or API requests. */
export function isAccountPageDocument(request: IncomingMessage, paths: WebAccountDocumentPaths) {
  const target = request.url ?? ''
  const separator = target.indexOf('?')
  const pathname = separator < 0 ? target : target.slice(0, separator)
  const query = separator < 0 ? '' : target.slice(separator + 1)
  if (!hasFreshDocumentHeaders(request) || !isCanonicalWebAccountPath(pathname) || !paths.isPage(pathname)) return false
  for (const key of new URLSearchParams(query).keys()) {
    if (key.toLowerCase() === '_rsc' || key.toLowerCase().startsWith('__next')) return false
  }
  return true
}

/** Independent credential/registration proofs, not private user operations. */
function isIndependentLegacyAuthFlow(path: string|undefined,method: string|undefined){
  if(method==='POST')return [
    '/api/auth/login','/api/auth/register','/api/auth/register/prepare','/api/auth/register/status','/api/auth/register/verify-code','/api/auth/register/send-email','/api/auth/register/send-email-code',
    '/api/auth/forgot-password','/api/auth/forgot-password/reset','/api/auth/forgot-password/email/send','/api/auth/forgot-password/email/verify','/api/auth/forgot-password/security/questions','/api/auth/forgot-password/security/verify',
    '/api/auth/reset-password','/api/auth/password/request','/api/auth/password/reset','/api/auth/resend-verification','/api/auth/hospital-check','/api/auth/hospital-check/answer',
  ].includes(path??'')
  if(method==='GET'||method==='HEAD')return ['/api/auth/register/status','/api/auth/verify-email','/api/auth/hospital-check/audio'].includes(path??'')
  return false
}

const invalidRecoveryPath='/api/auth/web-accounts/recover-invalid'
const invalidRecoveryView=(handle:string)=>createHash('sha256').update('ecfc:invalid-group-recovery:v1:'+handle).digest('hex')
function invalidGroupDocument(response:ServerResponse,handle:string){
  const digest=invalidRecoveryView(handle)
  // A read must never clear an opaque cookie: a delayed document response
  // could arrive after another tab has completed a new login. Require the
  // user to proceed from this exact expired group instead.
  response.writeHead(401,{'cache-control':'private, no-store','content-type':'text/html; charset=utf-8','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"})
  response.end('<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录已过期</title><style>body{margin:0;background:#f5f5f5;color:#222;font:16px system-ui;display:grid;min-height:100dvh;place-items:center}main{padding:32px;max-width:360px}button{padding:12px 24px;font:inherit;background:#164e63;color:white;border:0;border-radius:8px;cursor:pointer}@media(prefers-color-scheme:dark){body{background:#171717;color:#eee}}</style></head><body><main><h1>登录已过期</h1><p>请重新登录后继续使用私家E院。</p><form method="post" action="'+invalidRecoveryPath+'"><input type="hidden" name="view" value="'+digest+'"><button type="submit">重新登录</button></form></main></body></html>')
}
async function invalidRecoveryMatches(request:IncomingMessage,handle:string){
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(String(request.headers['content-type']??'')))return false
  const headers=new Headers()
  for(const name of ['origin','referer','sec-fetch-site','authorization','host','x-forwarded-host','x-forwarded-proto']){const value=request.headers[name];if(typeof value==='string')headers.set(name,value)}
  try{
    const host=request.headers.host
    const protocol=request.headers['x-forwarded-proto']==='https'?'https':'http'
    if(!host||!sameOriginWebAccountMutation(new Request(protocol+'://'+host+invalidRecoveryPath,{method:'POST',headers}),process.env.NODE_ENV!=='production'))return false
  }catch{return false}
  let body=''
  for await(const chunk of request){body+=String(chunk);if(body.length>256)return false}
  const params=new URLSearchParams(body)
  return params.getAll('view').length===1&&params.get('view')===invalidRecoveryView(handle)
}

export function withWebAccountIngress(
  handle: Handler, resolve: Resolver, enabled: () => boolean,
  edgeSecret?: () => string | undefined,
  resolveRecovery?: (handle: string) => Promise<WebAccountRecoveryView | null>,
  paths?: WebAccountDocumentPaths,
  resolveLegacy?: (tokens: string[],request:IncomingMessage) => Promise<LegacyAccountActor | null>,
  resolveDocument?: (handle:string)=>Promise<WebAccountDocumentAdmission>,
  enrollmentEnabled:()=>boolean=enabled,
): Handler {
  return async (request, response) => {
    // Never trust an admission header supplied by a client, even on legacy traffic.
    delete request.headers[webAccountAdmissionHeader]
    for (let i = request.rawHeaders.length - 2; i >= 0; i -= 2) {
      if (request.rawHeaders[i].toLowerCase() === webAccountAdmissionHeader) request.rawHeaders.splice(i, 2)
    }
    const handles = webAccountCookieValues(request.headers.cookie)
    const path = request.url?.split('?')[0]
    const authUnavailable = () => {
      if (isAccountSettingsDocument(request) || (paths && isAccountPageDocument(request, paths))) return unavailableDocument(response)
      response.setHeader('retry-after', '3')
      return finish(response, 503, 'WEB_ACCOUNT_AUTH_UNAVAILABLE')
    }
    const mediaRead = readWebAccountMediaReadView(request.url ?? '')
    if (mediaRead.present && ((!mediaRead.view && !mediaRead.legacyView) || !['GET','HEAD'].includes(request.method ?? ''))) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
    const headerLegacyOwner = request.headers['x-ecfc-account-legacy-owner']
    const headerLegacyVersion = request.headers['x-ecfc-account-legacy-session']
    if (mediaRead.legacyView && (headerLegacyOwner !== undefined || headerLegacyVersion !== undefined) && (headerLegacyOwner !== mediaRead.legacyView.ownerId || headerLegacyVersion !== mediaRead.legacyView.sessionVersion)) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
    const legacyOwner = mediaRead.legacyView?.ownerId ?? headerLegacyOwner
    const legacyVersion = mediaRead.legacyView?.sessionVersion ?? headerLegacyVersion
    const hasLegacyView = legacyOwner !== undefined || legacyVersion !== undefined
    if (handles.length === 0) {
      if (mediaRead.view || request.headers['x-ecfc-account-container'] !== undefined
        || request.headers['x-ecfc-account-generation'] !== undefined) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
      // Older unpinned management HEAD probes are independently verified by
      // the route and cannot return private user data.
      if (hasLegacyView && !(path === '/api/auth/web-accounts' && request.method === 'HEAD' && legacyVersion === undefined)) {
        if (!enabled() || !resolveLegacy || request.headers.authorization !== undefined || typeof legacyOwner !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(legacyOwner) || typeof legacyVersion !== 'string' || !/^[a-f0-9]{64}$/.test(legacyVersion)) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
        let pinned: LegacyAccountActor | null
        try { pinned = await resolveLegacy(legacyAccountCookieValues(request.headers.cookie),request) } catch {return authUnavailable()}
        if (!pinned || pinned.view.ownerId !== legacyOwner || pinned.view.sessionVersion !== legacyVersion || pinned.user.id !== legacyOwner) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
        response.setHeader('cache-control', 'private, no-store')
        if(mediaRead.legacyView){request.url=stripWebAccountMediaReadView(request.url??'');response.setHeader('referrer-policy','no-referrer')}
        return legacyScope.run(Object.freeze({ ...pinned }), () => handle(request, response))
      }
      // A browser that once enrolled may contain documents opened before the
      // feature existed. Once a later JWT is present, untagged private requests
      // must not borrow it. Genuinely new document navigation stays available.
      const marked=namedCookieValues(request.headers.cookie,webAccountFenceCookieName).length>0
      const hasLegacyCookie=legacyAccountCookieValues(request.headers.cookie).some(Boolean)
      if(enabled()&&hasLegacyCookie){
        if(request.headers.authorization!==undefined){if(marked)return finish(response,409,'STALE_ACCOUNT_VIEW');return handle(request,response)}
        const freshPage=isAccountSettingsDocument(request)||Boolean(paths&&isAccountPageDocument(request,paths))
        const staticRead=isAccountPublicBuildAsset(request)||Boolean(path&&paths?.isStaticAsset(path)&&['GET','HEAD'].includes(request.method??''))
        const probe=path==='/api/auth/web-accounts'&&request.method==='HEAD'
        const independentAuth=isIndependentLegacyAuthFlow(path,request.method)
        if(marked&&!freshPage&&!staticRead&&!probe&&!independentAuth)return finish(response,409,'STALE_ACCOUNT_VIEW')
        if(!staticRead&&!probe&&!independentAuth&&resolveLegacy){
          let pinned:LegacyAccountActor|null
          try{pinned=await resolveLegacy(legacyAccountCookieValues(request.headers.cookie),request)}catch{return authUnavailable()}
          if(pinned){response.setHeader('cache-control','private, no-store');return legacyScope.run(Object.freeze({...pinned}),()=>handle(request,response))}
          if(!freshPage)return finish(response,409,'STALE_ACCOUNT_VIEW')
          // A genuine new document with a confirmed invalid/consumed legacy
          // proof can safely return to login. Temporary DB failures above do
          // not clear anything. Never clear a valid container or another slot.
          const host=String(request.headers['x-forwarded-host']??request.headers.host??'').split(',')[0].trim().toLowerCase().replace(/:\d+$/,'')
          const expired=authCookieName+'=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'
          const cookies=host==='ecfc.fans'||host==='www.ecfc.fans'?[expired+'; Secure',expired+'; Secure; Domain='+authCookieDomain,expired+'; Secure; Domain=www.ecfc.fans']:[expired]
          response.setHeader('Set-Cookie',cookies);response.setHeader('location','/login');return finish(response,303,'WEB_ACCOUNT_REAUTH_REQUIRED')
        }
      }
      return handle(request, response)
    }
    if (handles.length !== 1 || !handles[0]) return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')
    if(path===invalidRecoveryPath&&request.method==='POST'){
      if(!enabled()||!resolveDocument||!(await invalidRecoveryMatches(request,handles[0])))return finish(response,409,'STALE_ACCOUNT_VIEW')
      try{
        const result=await resolveDocument(handles[0])
        if(result.kind!=='invalid'){response.setHeader('location','/settings/accounts');return finish(response,303,'WEB_ACCOUNT_SELECT_REQUIRED')}
        response.setHeader('Set-Cookie',webAccountCookieName+'=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0')
        response.setHeader('location','/login')
        return finish(response,303,'WEB_ACCOUNT_REAUTH_REQUIRED')
      }catch{return authUnavailable()}
    }


    if (path === '/api/auth/web-accounts' && (request.method === 'GET' || request.method === 'HEAD' || request.method === 'POST')) {
      return handle(request, response)
    }
    if (hasLegacyView) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
    // Once enrolled, legacy login/register/logout cannot replace the group
    // or pretend to log out while other sessions remain. Use management only.
    if (request.method === 'POST' && path && ['/api/auth/login', '/api/auth/register', '/api/auth/logout'].includes(path)) {
      return finish(response, 409, 'WEB_ACCOUNT_MANAGEMENT_REQUIRED')
    }
    if (!enabled() || request.headers.authorization !== undefined) {
      return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')
    }

    if (isAccountPublicBuildAsset(request)) return handle(request, response)

    // Only exact shipped public assets are admitted without a business actor.
    // Their proof has a distinct type and cannot admit a dynamic business request.
    const attachEdgeProof = async (kind?: 'asset') => {
      if (!edgeSecret) return true
      try {
        const proofKind=enrollmentEnabled()?kind:kind==='asset'?'existing-asset':'existing'
        const token = await issueWebAccountEdgeAdmission({ method: request.method ?? '', pathname: path ?? '', cookie: handles[0], kind:proofKind }, edgeSecret())
        if (!token) return false
        request.headers[webAccountAdmissionHeader] = token
        return true
      } catch { return false }
    }
    if (path && paths?.isStaticAsset(path) && ['GET','HEAD'].includes(request.method ?? '')) {
      if (!await attachEdgeProof('asset')) return authUnavailable()
      return handle(request, response)
    }

    // Default to a fence even for document/RSC reads; only the framework's
    // explicit new-document bootstrap may issue a page view later. Header
    // claims never imply a fresh document or an authenticated actor.
    const headerGeneration = request.headers['x-ecfc-account-generation']
    const headerContainer = request.headers['x-ecfc-account-container']
    if (mediaRead.view && (headerGeneration !== undefined || headerContainer !== undefined) && (headerGeneration !== mediaRead.view.generation || headerContainer !== mediaRead.view.containerId)) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
    const assertion = mediaRead.view?.generation ?? headerGeneration
    const container = mediaRead.view?.containerId ?? headerContainer
    const noView = assertion === undefined && container === undefined
    const isUnassertedSettingsDocument = noView && isAccountSettingsDocument(request)
    const isUnassertedPage = noView && (isUnassertedSettingsDocument || Boolean(paths && isAccountPageDocument(request, paths)))
    let actor:WebAccountActor|null=null
    let recovery: WebAccountRecoveryView | null = null
    try {
      if(isUnassertedPage&&resolveDocument){
        const result=await resolveDocument(handles[0])
        if(result.kind==='invalid'){
          return invalidGroupDocument(response,handles[0])
        }
        if(result.kind==='active')actor=result.actor
        else recovery=result.view
      }else actor=await resolve(handles[0])
    }catch{return authUnavailable()}
    if (!actor) {
      if (!recovery&&isUnassertedPage && resolveRecovery&&!resolveDocument) {
        try { recovery = await resolveRecovery(handles[0]) } catch { return authUnavailable() }
      }
      if (!recovery) return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')
      if (!isUnassertedSettingsDocument) {
        response.setHeader('location', '/settings/accounts')
        return finish(response, 303, 'WEB_ACCOUNT_SELECT_REQUIRED')
      }
    }
    if (actor && isUnassertedPage && (path === '/login' || path === '/register')) {
      response.setHeader('location', '/settings/accounts')
      return finish(response, 303, 'WEB_ACCOUNT_SELECT_REQUIRED')
    }
    if (actor && !isUnassertedPage && (container !== actor.containerId
      || typeof assertion !== 'string' || parseWebAccountViewGeneration(assertion) !== actor.generation)) {
      return finish(response, 409, 'STALE_ACCOUNT_VIEW')
    }

    if (!await attachEdgeProof()) return authUnavailable()

    response.setHeader('cache-control', 'private, no-store')
    if (mediaRead.present) {
      // The exact view was checked against the server actor above. Remove only
      // the two non-secret assertion fields before dispatching media handlers.
      request.url = stripWebAccountMediaReadView(request.url ?? '')
      response.setHeader('referrer-policy', 'no-referrer')
    }
    if (recovery) return recoveryScope.run(Object.freeze({ ...recovery }), () => handle(request, response))
    if (!actor) return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')
    return scope.run(Object.freeze({ ...actor }), () => handle(request, response))
  }
}
