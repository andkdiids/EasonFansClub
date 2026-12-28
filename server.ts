import 'next/dist/server/node-environment'
import { createServer, type IncomingMessage } from 'node:http'
import { createPacketHttpServer } from './lib/redemption-packet-http'
import type { Duplex } from 'node:stream'
import next from 'next'
import { createNextUpgradeBridge, isNextDevelopmentHmrUpgrade } from './lib/websocket-upgrade-owner'
import { WebSocket as WsWebSocket, WebSocketServer, type WebSocket } from 'next/dist/compiled/ws'
import { legacyAccountIssuedAt, legacyAccountViewFromTokenClaims, legacyCredentialDigest, type LegacyAccountActor } from './lib/web-account-legacy-view'
import { authCookieName, getCurrentUserFromSessionToken, verifySessionToken } from './lib/auth'
import { getClientIpFromHeaders } from './lib/client-ip'
import { webAccountCookieValues, withWebAccountIngress } from './lib/web-account-ingress'
import { deriveWebAccountEnrollmentHandle } from './lib/web-account-session-fence'
import { webAccountFenceCookieName } from './lib/web-account-web-policy'
import { admitWebAccountSocketMessage, attachWebAccountSocketFence, attachLegacyAccountSocketFence, authorizeWebAccountSocketLease, readLegacyAccountSocketProtocol, readWebAccountSocketProtocol, sendWebAccountSocketFrame, type WebAccountSocketLease, type LegacyAccountSocketLease } from './lib/web-account-socket-fence'
import { loadWebAccountDocumentPaths } from './lib/web-account-document-paths'
import { isWebAccountRuntimeEnabled,isWebAccountSessionSupported, webAccountStore } from './lib/web-account-runtime'
import { hasValidRequestOrigin } from './lib/security'
import { ensureRuntimeObservability } from './lib/runtime-observability'
import { startGlobalPointsGrantWorker } from './lib/global-points-grant-worker'
import { startShunNotifyWorker } from './lib/shun-notify-worker'
import { startPostReviewAggregateWorker } from './lib/post-review-aggregate-worker'
import { startDailyActionBadgeWorker } from './lib/daily-action-badge-event'
import { startMobilePushWorker } from './lib/mobile-push-sender'
import { isDbMaintenanceAllowed, isDeploymentDbMaintenanceHeld } from './lib/deployment-db-maintenance-hold'
import { realtimeHub, realtimePublisher } from './lib/realtime'
import {
  MOBILE_SOCKET_REAUTH_CLOSE_CODE,
  MOBILE_SOCKET_SESSION_MAX_MS,
  authorizeMobileSocket,
  shouldAttemptMobileSocketAuth,
} from './lib/mobile-socket-auth'
import { duelRealtimeHub } from './lib/guess-song-duel-realtime'
import { undercoverRealtimeHub } from './lib/undercover-star-realtime'
import { undercoverChatHub } from './lib/undercover-star-chat-realtime'

const websocketPath = '/ws'
const duelWebsocketPath = '/ws/duel'
const undercoverWebsocketPath = '/ws/undercover'
const undercoverChatWebsocketPath = '/ws/undercover-chat'
const maxPayload = 4096
const maxConnectionsPerUser = 8
const maxConnectionsPerIp = 20
const maxAttemptsPerIp = 30
const attemptWindowMs = 60_000
const heartbeatIntervalMs = 30_000
const activityAutoCheckInIntervalMs = 60_000
const websocketPaths = [websocketPath, duelWebsocketPath, undercoverWebsocketPath, undercoverChatWebsocketPath] as const

const websocketMetrics = {
  upgradeRejected: 0,
  connectionOpen: 0,
  connectionClose: 0,
  error: 0,
}

type RateWindow = { startedAt: number; count: number }
type RealtimeSocket = WebSocket & { isAlive?: boolean; realtimeUserId?: string; realtimeIp?: string }

const activeConnectionsByUser = new Map<string, number>()
const activeConnectionsByIp = new Map<string, number>()
const upgradeAttemptsByIp = new Map<string, RateWindow>()
const realtimeSockets = new Set<RealtimeSocket>()

function releaseSha() {
  const value = process.env.DEPLOY_SHA?.trim() || ''
  return /^[0-9a-f]{40}$/i.test(value) ? value : 'unknown'
}

function runtimeName() {
  return process.env.NODE_ENV || 'unknown'
}

function websocketLog(event: string, details: Record<string, unknown> = {}) {
  console.info(`[${event}]`, {
    event,
    runtime: runtimeName(),
    release: releaseSha(),
    ...details,
  })
}

function websocketErrorLog(details: Record<string, unknown> = {}) {
  websocketMetrics.error += 1
  console.warn('[websocket.error]', {
    event: 'websocket.error',
    runtime: runtimeName(),
    release: releaseSha(),
    ...details,
  })
}

function firstHeader(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function requestIp(request: IncomingMessage) {
  return getClientIpFromHeaders(request.headers, request.socket.remoteAddress)
}

function cookieValues(request: IncomingMessage, name: string) {
  const cookieHeader = firstHeader(request.headers.cookie) || ''
  const values: string[] = []
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=')
    if (separator <= 0 || part.slice(0, separator).trim() !== name) continue
    const value = part.slice(separator + 1).trim()
    try {
      values.push(decodeURIComponent(value))
    } catch {
      values.push(value)
    }
  }
  return values
}

function requestUrl(request: IncomingMessage) {
  const host = firstHeader(request.headers['x-forwarded-host']) || firstHeader(request.headers.host) || '127.0.0.1'
  const protocol = firstHeader(request.headers['x-forwarded-proto']) || 'http'
  return new URL(request.url || '/', `${protocol}://${host}`)
}

function toWebRequest(request: IncomingMessage) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    const normalized = Array.isArray(value) ? value.join(', ') : value
    if (normalized !== undefined) headers.set(name, normalized)
  }
  return new Request(requestUrl(request), { headers })
}

function rejectUpgrade(socket: Duplex, status: number, message: string, path = 'unknown') {
  websocketMetrics.upgradeRejected += 1
  websocketLog('websocket.upgrade.rejected', {
    path,
    status,
    reason: message,
    upgradeRejected: websocketMetrics.upgradeRejected,
  })
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

function isUpgradeAllowed(ip: string) {
  const now = Date.now()
  const window = upgradeAttemptsByIp.get(ip)
  if (!window || now - window.startedAt >= attemptWindowMs) {
    upgradeAttemptsByIp.set(ip, { startedAt: now, count: 1 })
    return true
  }
  window.count += 1
  return window.count <= maxAttemptsPerIp
}

function increment(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) || 0) + 1)
}

function decrement(map: Map<string, number>, key: string) {
  const next = (map.get(key) || 1) - 1
  if (next > 0) map.set(key, next)
  else map.delete(key)
}

function parsePort() {
  const flagIndex = process.argv.findIndex((argument) => argument === '-p' || argument === '--port')
  const cliPort = flagIndex >= 0 ? process.argv[flagIndex + 1] : undefined
  const parsed = Number(cliPort || process.env.PORT || 3000)
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65_536 ? parsed : 3000
}

async function authorizeUpgrade(request: IncomingMessage, socket: Duplex) {
  const url = requestUrl(request)
  if (url.pathname !== websocketPath && url.pathname !== duelWebsocketPath && url.pathname !== undercoverWebsocketPath && url.pathname !== undercoverChatWebsocketPath) {
    rejectUpgrade(socket, 404, 'Not Found', url.pathname)
    return null
  }

  const ip = requestIp(request)
  if (!isUpgradeAllowed(ip)) {
    rejectUpgrade(socket, 429, 'Too Many Requests', url.pathname)
    return null
  }

  const webRequest = toWebRequest(request)
  const tokens = cookieValues(request, authCookieName)
  const mobileAttempted = shouldAttemptMobileSocketAuth({
    path: url.pathname,
    authorization: firstHeader(request.headers.authorization),
  })
  // Origin is a cookie-CSRF defence. A native client sends no Origin and cannot
  // be tricked into attaching a Bearer token by another site, so the check is
  // enforced for the cookie path only.
  if (!mobileAttempted && !hasValidRequestOrigin(webRequest)) {
    rejectUpgrade(socket, 403, 'Forbidden', url.pathname)
    return null
  }

  if ((activeConnectionsByIp.get(ip) || 0) >= maxConnectionsPerIp) {
    rejectUpgrade(socket, 429, 'Too Many Requests', url.pathname)
    return null
  }

  // The subprotocol is an immutable, non-secret document precondition.
  // It never replaces the browser cookie or allows a legacy fallback.
  const accountHandles = webAccountCookieValues(request.headers.cookie)
  const accountProtocol = readWebAccountSocketProtocol(request.headers['sec-websocket-protocol'])
  if (accountHandles.length) {
    if (!isWebAccountSessionSupported() || accountHandles.length !== 1 || !accountHandles[0] || request.headers.authorization !== undefined || !accountProtocol) {
      rejectUpgrade(socket, 401, 'Unauthorized', url.pathname)
      return null
    }
    try {
      const webAccountLease = await authorizeWebAccountSocketLease(accountHandles[0], request.headers['sec-websocket-protocol'], webAccountStore.resolve)
      if (!webAccountLease) {
        rejectUpgrade(socket, 401, 'Unauthorized', url.pathname)
        return null
      }
      const { actor } = webAccountLease
      if ((activeConnectionsByUser.get(actor.userId) || 0) >= maxConnectionsPerUser) {
        rejectUpgrade(socket, 429, 'Too Many Requests', url.pathname)
        return null
      }
      return { user: { id: actor.userId }, ip, channel: url.pathname === duelWebsocketPath ? 'duel' as const : url.pathname === undercoverWebsocketPath ? 'undercover' as const : url.pathname === undercoverChatWebsocketPath ? 'undercover-chat' as const : 'summary' as const, webAccountLease }
    } catch {
      rejectUpgrade(socket, 503, 'Service Unavailable', url.pathname)
      return null
    }
  }
  const rawProtocols = request.headers['sec-websocket-protocol']
  const legacyProtocol = readLegacyAccountSocketProtocol(rawProtocols)
  const markedBrowser = cookieValues(request,webAccountFenceCookieName).length>0
  if ((legacyProtocol && (mobileAttempted||!isWebAccountSessionSupported())) || (isWebAccountSessionSupported()&&markedBrowser&&!legacyProtocol&&!mobileAttempted) || (!legacyProtocol&&typeof rawProtocols==='string'&&rawProtocols.toLowerCase().includes('ecfc-legacy-view-v1.'))) {
    rejectUpgrade(socket,401,'Unauthorized',url.pathname);return null
  }
  if (accountProtocol || (typeof rawProtocols === 'string' && rawProtocols.toLowerCase().includes('ecfc-account-view-v1.'))) {
    rejectUpgrade(socket, 401, 'Unauthorized', url.pathname)
    return null
  }

  if (!tokens.length && !mobileAttempted) {
    rejectUpgrade(socket, 401, 'Unauthorized', url.pathname)
    return null
  }

  try {
    // A native client authenticates the summary channel with its Bearer access
    // token; an explicit but invalid Bearer token never falls back to a cookie.
    if (mobileAttempted) {
      const mobileIdentity = await authorizeMobileSocket(webRequest)
      if (!mobileIdentity) {
        rejectUpgrade(socket, 401, 'Unauthorized', url.pathname)
        return null
      }
      if ((activeConnectionsByUser.get(mobileIdentity.userId) || 0) >= maxConnectionsPerUser) {
        rejectUpgrade(socket, 429, 'Too Many Requests', url.pathname)
        return null
      }
      return {
        user: { id: mobileIdentity.userId },
        ip,
        channel: 'summary' as const,
        mobileSessionId: mobileIdentity.sessionId,
      }
    }

    let user: Awaited<ReturnType<typeof getCurrentUserFromSessionToken>> = null
    let authUnavailable = false
    let authenticatedToken:string|null=null
    for (const token of tokens) {
      try {
        user = await getCurrentUserFromSessionToken(token)
        if (user) {authenticatedToken=token;break}
      } catch {
        // A stale duplicate cookie must not hide a valid later cookie. Keep
        // service failures distinct from an actually unauthenticated socket.
        authUnavailable = true
      }
    }
    if (!user) {
      rejectUpgrade(socket, authUnavailable ? 503 : 401, authUnavailable ? 'Service Unavailable' : 'Unauthorized', url.pathname)
      return null
    }
    if ((activeConnectionsByUser.get(user.id) || 0) >= maxConnectionsPerUser) {
      rejectUpgrade(socket, 429, 'Too Many Requests', url.pathname)
      return null
    }
    let legacyAccountLease:LegacyAccountSocketLease|undefined
    if(isWebAccountSessionSupported()&&authenticatedToken){
      const claims=await verifySessionToken(authenticatedToken)
      const view=legacyAccountViewFromTokenClaims(claims), issued=legacyAccountIssuedAt(claims)
      const origin=new URL(firstHeader(request.headers.origin)||requestUrl(request).origin).origin
      const enrollment=issued&&view?deriveWebAccountEnrollmentHandle({userId:view.ownerId,authenticatedAt:issued,sessionNonce:claims?.sessionNonce},origin,process.env.JWT_SECRET):null
      if(!view||view.ownerId!==user.id||!enrollment||(legacyProtocol&&(legacyProtocol.ownerId!==view.ownerId||legacyProtocol.sessionVersion!==view.sessionVersion))||await webAccountStore.hasEnrollmentHandle(enrollment)){rejectUpgrade(socket,401,'Unauthorized',url.pathname);return null}
      const originalToken=authenticatedToken
      legacyAccountLease={view,origin,validate:async()=>!await webAccountStore.hasEnrollmentHandle(enrollment)&&(await getCurrentUserFromSessionToken(originalToken))?.id===view.ownerId}
    }
    return { user, ip, channel: url.pathname === duelWebsocketPath ? 'duel' as const : url.pathname === undercoverWebsocketPath ? 'undercover' as const : url.pathname === undercoverChatWebsocketPath ? 'undercover-chat' as const : 'summary' as const,legacyAccountLease }
  } catch (error) {
    websocketErrorLog({ stage: 'authorize', errorName: error instanceof Error ? error.name : 'UNKNOWN', path: url.pathname })
    rejectUpgrade(socket, 503, 'Service Unavailable', url.pathname)
    return null
  }
}

async function resolveLegacyAccountView(tokens: string[],request:IncomingMessage): Promise<LegacyAccountActor | null> {
  for (const token of tokens) {
    const claims = await verifySessionToken(token)
    const view = legacyAccountViewFromTokenClaims(claims)
    if (!claims) continue
    const user = await getCurrentUserFromSessionToken(token)
    if (!user) continue
    const issued=legacyAccountIssuedAt(claims)
    if(!view||!issued||user.id!==view.ownerId)return null
    const origin=requestUrl(request).origin
    const enrollment=deriveWebAccountEnrollmentHandle({userId:user.id,authenticatedAt:issued,sessionNonce:claims.sessionNonce},origin,process.env.JWT_SECRET)
    if(!enrollment)throw Error('Web account authorization unavailable')
    if(await webAccountStore.hasEnrollmentHandle(enrollment)){
      // Only a lost initial response may be recovered using the original
      // credentials: generation 1, original active owner, same site.
      const path=requestUrl(request).pathname
      if(path!=='/settings/accounts'&&path!=='/api/auth/web-accounts')return null
      const active=await webAccountStore.resolve(enrollment)
      if(!active||active.generation!==1||active.userId!==user.id)return null
    }
    return {view,user,credentialDigest:legacyCredentialDigest(token)}
  }
  return null
}

async function start() {
  ensureRuntimeObservability()
  const dev = process.env.NODE_ENV === 'development'
  const port = parsePort()
  const hostname = process.env.HOST || '127.0.0.1'
  const nextUpgradeBridge = createNextUpgradeBridge()
  const app = next({ dev, hostname, port, httpServer: nextUpgradeBridge.httpServer })
  const handle = app.getRequestHandler()
  await app.prepare()
  const accountDocumentPaths = isWebAccountSessionSupported() ? loadWebAccountDocumentPaths(process.cwd(), dev) : undefined
  const dispatch = withWebAccountIngress(handle, webAccountStore.resolve, isWebAccountSessionSupported, () => process.env.JWT_SECRET, webAccountStore.resolveRecovery, accountDocumentPaths, resolveLegacyAccountView, webAccountStore.resolveDocument,isWebAccountRuntimeEnabled)
  if(process.env.REDEMPTION_PACKET_HTTP_RUNTIME==='1'){
    // Reuse exactly the same cookie, generation and mobile authentication
    // ingress. Return before starting Web jobs and WebSockets.
    const db=new URL(process.env.DATABASE_URL??'')
    if(dev||hostname!=='127.0.0.1'||db.searchParams.get('connection_limit')!=='4'||db.searchParams.get('pool_timeout')!=='2'||!isWebAccountSessionSupported())throw Error('Packet runtime bootstrap required')
    const packet=createPacketHttpServer(dispatch,releaseSha(),isDeploymentDbMaintenanceHeld)
    for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>{
      void packet.drain().then(drained=>{
        if(!drained)console.error('[packet-http] drain timed out before all dispatches and sockets settled',packet.drainDiagnostics())
        process.exit(drained?0:1)
      })
    })
    packet.on('error',()=>{console.error('[packet-http] listener failed');process.exitCode=1})
    packet.listen(port,'127.0.0.1',()=>console.info('[packet-http] ready on loopback',port,releaseSha()))
    return
  }
  const stopGlobalPointsGrantWorker = process.env.NODE_ENV === 'production'
    ? startGlobalPointsGrantWorker()
    : null
  // Deliveries that were abandoned mid-choice are swept by the server, never by
  // the browser: an actor closing the tab must still notify the victim.
  const stopShunNotifyWorker = process.env.NODE_ENV === 'production'
    ? startShunNotifyWorker()
    : null
  const stopPostReviewAggregateWorker = process.env.NODE_ENV === 'production' ? startPostReviewAggregateWorker() : null
  const stopDailyActionBadgeWorker = process.env.NODE_ENV === 'production'
    ? startDailyActionBadgeWorker()
    : null
  // Queued mobile push deliveries drain through the guarded Expo sender; a
  // missing EXPO_ACCESS_TOKEN holds the queue instead of failing deliveries.
  const stopMobilePushWorker = process.env.NODE_ENV === 'production'
    ? startMobilePushWorker()
    : null

  const server = createServer((request, response) => {
    void dispatch(request, response)
  })
  const websocketServer = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload,
    perMessageDeflate: false,
  })

  websocketServer.on('connection', (socket: RealtimeSocket, request: IncomingMessage, auth: { user: { id: string }; ip: string; channel: 'summary' | 'duel' | 'undercover' | 'undercover-chat'; mobileSessionId?: string; webAccountLease?: WebAccountSocketLease; legacyAccountLease?:LegacyAccountSocketLease }) => {
    const { user, ip } = auth
    const accountFence = auth.webAccountLease ? attachWebAccountSocketFence(socket, auth.webAccountLease, webAccountStore.resolve) : auth.legacyAccountLease ? attachLegacyAccountSocketFence(socket,auth.legacyAccountLease) : null
    const path = requestUrl(request).pathname
    socket.isAlive = true
    socket.realtimeUserId = user.id
    socket.realtimeIp = ip
    realtimeSockets.add(socket)
    websocketMetrics.connectionOpen += 1
    websocketLog('websocket.connection.open', {
      path,
      channel: auth.channel,
      mobile: Boolean(auth.mobileSessionId),
      activeConnections: realtimeSockets.size,
      connectionOpen: websocketMetrics.connectionOpen,
    })
    increment(activeConnectionsByUser, user.id)
    increment(activeConnectionsByIp, ip)
    let closed = false
    let reauthTimer: ReturnType<typeof setTimeout> | null = null
    if (auth.mobileSessionId) {
      // Native sockets are bounded: the client reconnects with a freshly
      // refreshed access token, so revoked sessions stop streaming quickly.
      reauthTimer = setTimeout(() => {
        if (socket.readyState === WsWebSocket.OPEN) socket.close(MOBILE_SOCKET_REAUTH_CLOSE_CODE, 'session-refresh')
      }, MOBILE_SOCKET_SESSION_MAX_MS)
    }

    const removeFromHub = auth.channel === 'summary'
      ? realtimeHub.add(user.id, socket)
      : auth.channel === 'duel'
        ? () => duelRealtimeHub.detach(socket)
        : auth.channel === 'undercover-chat'
          ? () => undercoverChatHub.detach(socket)
          : () => undercoverRealtimeHub.detach(socket)
    if (auth.channel === 'duel') duelRealtimeHub.attach(user.id, socket)
    if (auth.channel === 'undercover') undercoverRealtimeHub.attach(user.id, socket)
    if (auth.channel === 'undercover-chat') undercoverChatHub.attach(user.id, socket)

    const cleanup = () => {
      if (closed) return
      closed = true
      if (reauthTimer) clearTimeout(reauthTimer)
      accountFence?.dispose()
      realtimeSockets.delete(socket)
      removeFromHub()
      decrement(activeConnectionsByUser, user.id)
      decrement(activeConnectionsByIp, ip)
    }

    socket.on('pong', () => { socket.isAlive = true })
    const handleMessage = (data: Buffer | string) => {
      const payload = String(data)
      if (payload === 'ping') {
        sendWebAccountSocketFrame(socket, 'pong')
        return
      }
      if (auth.channel === 'duel') {
        void duelRealtimeHub.handleMessage(socket, data)
        return
      }
      if (auth.channel === 'undercover') {
        void undercoverRealtimeHub.handleMessage(socket, data)
        return
      }
      if (auth.channel === 'undercover-chat') {
        void undercoverChatHub.handleMessage(socket, data)
        return
      }
      socket.close(1008, 'read-only realtime channel')
    }
    let pendingAccountMessages = 0
    socket.on('message', (data: Buffer | string) => {
      if (!accountFence) { handleMessage(data); return }
      // Each command is admitted by the current container; never use a newly
      // active actor to complete queued work from the previous document.
      if (pendingAccountMessages >= 32) { accountFence.retire(1011); return }
      pendingAccountMessages++
      void admitWebAccountSocketMessage(socket).then(valid => { if (valid && accountFence.isLive()) handleMessage(data) }).finally(() => { pendingAccountMessages-- })
    })
    socket.on('close', (code) => {
      cleanup()
      websocketMetrics.connectionClose += 1
      websocketLog('websocket.connection.close', {
        path,
        channel: auth.channel,
        code,
        activeConnections: realtimeSockets.size,
        connectionClose: websocketMetrics.connectionClose,
      })
    })
    socket.on('error', (error) => {
      websocketErrorLog({ stage: 'connection', path, channel: auth.channel, errorName: error instanceof Error ? error.name : 'UNKNOWN' })
      cleanup()
    })

    if (auth.channel !== 'summary') return
    void realtimePublisher.sendInitial(user.id, socket).catch((error) => {
      console.error('[realtime.initial-summary]', error)
      socket.close(1011, 'summary unavailable')
    })
  })

  server.on('upgrade', (request, socket, head) => {
    // Next owns only development HMR; application paths retain exclusive authentication.
    if (isNextDevelopmentHmrUpgrade((request.url || '').split('?')[0], dev)) {
      if (!nextUpgradeBridge.forward(request, socket, head)) rejectUpgrade(socket, 503, 'Service Unavailable', '/_next/webpack-hmr')
      return
    }
    void authorizeUpgrade(request, socket).then((auth) => {
      if (!auth) return
      websocketServer.handleUpgrade(request, socket, head, (websocket) => {
        websocketServer.emit('connection', websocket, request, auth)
      })
    }).catch((error) => {
      const path = requestUrl(request).pathname
      websocketErrorLog({ stage: 'upgrade', path, errorName: error instanceof Error ? error.name : 'UNKNOWN' })
      rejectUpgrade(socket, 503, 'Service Unavailable', path)
    })
  })

  const heartbeat = setInterval(() => {
    for (const socket of realtimeSockets) {
      if (socket.isAlive === false) {
        socket.terminate()
        continue
      }
      socket.isAlive = false
      void admitWebAccountSocketMessage(socket).then(valid => { if (valid && socket.readyState === WsWebSocket.OPEN) socket.ping() })
    }
  }, heartbeatIntervalMs)

  // Keep the end-of-activity reconciliation in the same production process as
  // the custom HTTP/WebSocket entrypoint. Each candidate is re-checked and
  // locked in its own transaction, so overlapping ticks and restarts are safe.
  let nextSpecialPrescriptionHealthAt = 0
  let activityAutoCheckInRunning = false
  const runActivityAutoCheckIn = async () => {
    if (!isDbMaintenanceAllowed()) return
    if (activityAutoCheckInRunning) return
    activityAutoCheckInRunning = true
    try {
      const [{ autoCheckInEndedActivityRegistrations }, { drawDueActivityLotteries }, { grantEligibleActivityBadges }, { expireUserBadges }, { scanSustainedBadgeQualifications }, { dispatchDueTopicActivityRewards, expireTopicActivityPins }, { dispatchDueTopicActivityV2Rewards }, { drawDueTopicLotteries, expirePendingTopicLotterySubmissions }, { deliverTopicLotteryNotices, purgeExpiredTopicLotteryPII }, { deliverDueConcertReminders }] = await Promise.all([
        import('./lib/activity-registration'),
        import('./lib/activity-lottery'),
        import('./lib/activity-badge-rewards'),
        import('./lib/badge-expiration'),
        import('./lib/aspirin-badge'),
        import('./lib/topic-activity'),
        import('./lib/topic-activity-v2'),
        import('./lib/topic-activity-v2-lottery'),
        import('./lib/topic-activity-v2-lottery-fulfillment'),
        import('./lib/concert-reminders'),
      ])
      const runSpecialPrescriptionHealth = process.env.DAILY_PRESCRIPTION_SPECIAL_V2 === '1'
        && Date.now() >= nextSpecialPrescriptionHealthAt
      const specialPrescriptionHealthTask = runSpecialPrescriptionHealth
        ? import('./lib/special-prescription-health')
            .then(({ notifySpecialPrescriptionUnavailableSongs }) => notifySpecialPrescriptionUnavailableSongs())
            .then(({ invalidDays, notified }) => {
              nextSpecialPrescriptionHealthAt = Date.now() + 5 * 60_000
              if (notified) console.info('[daily-prescription.special-assets]', { invalidDays, notified })
            })
            .catch((error) => console.error('[daily-prescription.special-assets.failed]', {
              errorName: error instanceof Error ? error.name : 'UNKNOWN',
            }))
        : Promise.resolve()

      const concertReminderTask = deliverDueConcertReminders()
        .then((result) => ({ ...result, failed: false as const }))
        .catch((error) => {
          console.error('[concert-reminder.delivery.failed]', {
            event: 'concert_reminder.delivery.failed',
            errorName: error instanceof Error ? error.name : 'UNKNOWN',
          })
          return { scanned: 0, delivered: 0, failed: true as const }
        })
      const [expirationResult, result, lotteryResult, badgeRewardResult, sustainedQualificationResult, topicRewardResult, topicV2RewardResult, topicPinResult, expirePendingResult, topicLotteryResult, concertReminders] = await Promise.all([
        expireUserBadges(),
        autoCheckInEndedActivityRegistrations({ batchSize: 100 }),
        drawDueActivityLotteries({ batchSize: 200 }),
        grantEligibleActivityBadges({ batchSize: 200 }),
        scanSustainedBadgeQualifications(),
        dispatchDueTopicActivityRewards({ batchSize: 200 }),
        dispatchDueTopicActivityV2Rewards({ batchSize: 200 }),
        expireTopicActivityPins(),
        expirePendingTopicLotterySubmissions({ batchSize: 50 }),
        drawDueTopicLotteries({ batchSize: 50 }),
        concertReminderTask,
        specialPrescriptionHealthTask,
      ])
      await import('./lib/annual-memoir-worker')
        .then(({ runAnnualMemoirMaintenance }) => runAnnualMemoirMaintenance())
        .catch((error) => console.error('[annual-memoir.maintenance.failed]', {
          errorName: error instanceof Error ? error.name : 'UNKNOWN',
        }))
      // Results commit before notices; retryable outbox and retention use the
      // existing heartbeat, without a new worker/service/workflow.
      const [topicLotteryNotices, topicLotteryPii] = await Promise.all([deliverTopicLotteryNotices({ batchSize: 100 }), purgeExpiredTopicLotteryPII({ batchSize: 100 })])
      if (expirationResult.expiredCount || expirationResult.clearedEquippedCount || result.scanned || result.failed || lotteryResult.scanned || lotteryResult.failed || badgeRewardResult.scannedActivities || badgeRewardResult.granted || badgeRewardResult.failed || sustainedQualificationResult.evaluated || sustainedQualificationResult.granted || sustainedQualificationResult.restored || sustainedQualificationResult.grayed || sustainedQualificationResult.revoked || sustainedQualificationResult.failed || topicRewardResult.processed || topicV2RewardResult.processed || topicV2RewardResult.failed || topicPinResult.unpinned || expirePendingResult.expired || topicLotteryResult.scanned || topicLotteryNotices.scanned || topicLotteryPii.scanned || concertReminders.delivered || concertReminders.failed) {
        console.info('[activities.auto-check-in.completed]', {
          event: 'activities.auto_check_in.completed',
          badgeExpiration: expirationResult,
          scanned: result.scanned,
          processed: result.processed,
          failed: result.failed,
          lotteries: lotteryResult,
          activityBadgeRewards: badgeRewardResult,
          sustainedBadgeQualifications: sustainedQualificationResult,
          topicActivityRewards: topicRewardResult,
          topicActivityV2Rewards: topicV2RewardResult,
          topicActivityPins: topicPinResult,
          expirePendingTopicLotteries: expirePendingResult,
          topicLottery: topicLotteryResult,
          topicLotteryNotices,
          topicLotteryPii,
          concertReminders,
        })
      }
    } catch (error) {
      console.error('[activities.auto-check-in.failed]', {
        event: 'activities.auto_check_in.failed',
        error: error instanceof Error ? { name: error.name, message: error.message } : String(error),
      })
    } finally {
      activityAutoCheckInRunning = false
    }
  }
  const activityAutoCheckInEnabled = process.env.NODE_ENV === 'production'
  if (activityAutoCheckInEnabled && isDeploymentDbMaintenanceHeld()) {
    console.info('[deployment.db-maintenance.held]', {
      event: 'deployment.db_maintenance.held',
      release: releaseSha(),
    })
  }
  const productionActivityAutoCheckInHeartbeat = activityAutoCheckInEnabled
    ? setInterval(() => { void runActivityAutoCheckIn() }, activityAutoCheckInIntervalMs)
    : null
  if (activityAutoCheckInEnabled) void runActivityAutoCheckIn()

  const shutdown = () => {
    clearInterval(heartbeat)
    if (productionActivityAutoCheckInHeartbeat) clearInterval(productionActivityAutoCheckInHeartbeat)
    stopGlobalPointsGrantWorker?.()
    stopShunNotifyWorker?.()
    stopDailyActionBadgeWorker?.()
    stopPostReviewAggregateWorker?.()
    stopMobilePushWorker?.()
    for (const socket of realtimeSockets) socket.close(1001, 'server shutdown')
    websocketServer.close()
    server.close()
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)

  server.listen(port, hostname, () => {
    websocketLog('websocket.server.started', {
      port,
      hostname,
      paths: websocketPaths,
      activeConnections: realtimeSockets.size,
    })
    console.log(`[ecfc] Next + realtime server listening on http://${hostname}:${port}`)
  })
}

void start().catch((error) => {
  websocketErrorLog({ stage: 'startup', errorName: error instanceof Error ? error.name : 'UNKNOWN' })
  console.error('[ecfc.server]', error)
  process.exitCode = 1
})
