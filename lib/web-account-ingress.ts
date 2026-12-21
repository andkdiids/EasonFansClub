import { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebAccountActor } from './web-account-store'
import { parseWebAccountViewGeneration } from './web-account-session-fence'
import { webAccountCookieName } from './web-account-web-policy'

const contextKey = Symbol.for('ecfc.web-account.request-context.v1')
const shared = globalThis as typeof globalThis & { [contextKey]?: AsyncLocalStorage<Readonly<WebAccountActor>> }
const scope = shared[contextKey] ??= new AsyncLocalStorage<Readonly<WebAccountActor>>()

export const getWebAccountRequestActor = () => scope.getStore()

type Resolver = (handle: string) => Promise<WebAccountActor | null>
type Handler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>

export function webAccountCookieValues(cookieHeader?: string) {
  return (cookieHeader ?? '').split(';').flatMap((entry) => {
    const trimmed = entry.trim()
    if (trimmed === webAccountCookieName) return ['']
    if (!trimmed.startsWith(webAccountCookieName + '=')) return []
    return [trimmed.slice(webAccountCookieName.length + 1)]
  })
}

function finish(response: ServerResponse, status: number, code: string) {
  response.writeHead(status, {
    'cache-control': 'private, no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify({ ok: false, code }))
}

export function withWebAccountIngress(handle: Handler, resolve: Resolver, enabled: () => boolean): Handler {
  return async (request, response) => {
    const handles = webAccountCookieValues(request.headers.cookie)
    if (handles.length === 0) {
      if (request.headers['x-ecfc-account-container'] !== undefined
        || request.headers['x-ecfc-account-generation'] !== undefined) return finish(response, 409, 'STALE_ACCOUNT_VIEW')
      return handle(request, response)
    }
    if (handles.length !== 1 || !handles[0]) return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')

    const path = request.url?.split('?')[0]
    if (path === '/api/auth/web-accounts' && (request.method === 'GET' || request.method === 'POST')) {
      return handle(request, response)
    }
    if (!enabled() || request.headers.authorization !== undefined) {
      return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')
    }

    let actor: WebAccountActor | null
    try {
      actor = await resolve(handles[0])
    } catch {
      return finish(response, 503, 'WEB_ACCOUNT_AUTH_UNAVAILABLE')
    }
    if (!actor) return finish(response, 401, 'WEB_ACCOUNT_AUTH_REQUIRED')

    // Default to a fence even for document/RSC reads; only the framework's
    // explicit new-document bootstrap may issue a page view later. Header
    // claims never imply a fresh document or an authenticated actor.
    const assertion = request.headers['x-ecfc-account-generation']
    if (request.headers['x-ecfc-account-container'] !== actor.containerId
      || typeof assertion !== 'string' || parseWebAccountViewGeneration(assertion) !== actor.generation) {
      return finish(response, 409, 'STALE_ACCOUNT_VIEW')
    }

    response.setHeader('cache-control', 'private, no-store')
    return scope.run(Object.freeze({ ...actor }), () => handle(request, response))
  }
}
