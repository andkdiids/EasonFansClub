import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import next from 'next'
import { WebSocketServer, WebSocket, type WebSocket as CompiledWebSocket } from 'next/dist/compiled/ws'
import { createNextUpgradeBridge, isNextDevelopmentHmrUpgrade } from '../lib/websocket-upgrade-owner'

const FixtureWebSocket = WebSocket as unknown as new (url: string, options: {headers: Record<string,string>; handshakeTimeout: number}) => CompiledWebSocket & { once(event: 'close', listener: () => void): void }
const fixtureParent = resolve('tests/fixtures')
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

test('Next development HMR only is explicitly routed to the framework', () => {
  assert.equal(isNextDevelopmentHmrUpgrade('/_next/webpack-hmr', true), true)
  for (const path of ['/ws', '/ws/duel', '/ws/undercover', '/ws/undercover-chat', '/_next/webpack-hmr/extra']) {
    assert.equal(isNextDevelopmentHmrUpgrade(path, true), false)
  }
  assert.equal(isNextDevelopmentHmrUpgrade('/_next/webpack-hmr', false), false)
  const bridge = createNextUpgradeBridge()
  assert.equal(bridge.httpServer.listening, false)
  assert.equal(bridge.httpServer.listenerCount('upgrade'), 0)
})

test('real Next HTTP warmup and upgrade middleware must not race the application socket', {
  skip: process.env.WEBSOCKET_OWNER_NEXT_QA !== '1', timeout: 240_000,
}, async () => {
  const child = process.env.WEBSOCKET_OWNER_CHILD
  const fixture = child ? resolve(process.env.WEBSOCKET_OWNER_FIXTURE || '') : await mkdtemp(join(fixtureParent, 'websocket-owner-'))
  assert.ok(resolve(fixture).startsWith(join(fixtureParent, 'websocket-owner-')))
  if (!child) {
    await mkdir(join(fixture, 'pages', 'api'), { recursive: true })
    await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'websocket-owner-fixture', private: true }))
    await writeFile(join(fixture, 'next.config.js'), 'module.exports={experimental:{cpus:1},eslint:{ignoreDuringBuilds:true}}\n')
    await writeFile(join(fixture, 'pages', 'index.js'), 'export default function Home(){return null}\n')
    await writeFile(join(fixture, 'pages', 'login.js'), 'export default function Login(){return null}\n')
    await writeFile(join(fixture, 'pages', 'api', 'ready.js'), "export default function handler(req,res){res.status(200).json({ok:true})}\n")
    await writeFile(join(fixture, 'middleware.js'), "import {NextResponse} from 'next/server'; export function middleware(req){if(!req.cookies.get('session'))return NextResponse.redirect(new URL('/login',req.url));return NextResponse.next()} export const config={matcher:['/ws','/ws/duel','/ws/undercover','/ws/undercover-chat']}\n")
  }
  const paths = ['/ws', '/ws/duel', '/ws/undercover', '/ws/undercover-chat']
  async function exercise(isolated: boolean) {
    let nativeToken = 'synthetic-allowed'
    let verifyNative = async (authorization: string) => authorization === 'Bearer ' + nativeToken
    let revokeNative: (() => Promise<void>) | undefined
    let cleanupNative: (() => Promise<void>) | undefined
    if (process.env.WEBSOCKET_OWNER_MYSQL_QA === '1') {
      const db = new URL(process.env.DATABASE_URL || '')
      assert.deepEqual([db.protocol, db.hostname, db.port, db.pathname], ['mysql:', '127.0.0.1', '33440', '/ecfc_websocket_owner_qa'])
      process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
      process.env.JWT_SECRET = randomBytes(48).toString('hex')
      const { prisma } = await import('../lib/prisma')
      const { createMobileAccessToken } = await import('../lib/mobile-auth')
      const { authorizeMobileSocket } = await import('../lib/mobile-socket-auth')
      const name = 'socket-owner-' + randomUUID()
      const user = await prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',email:name+'@example.invalid',status:'ACTIVE',role:'USER',Profile:{create:{displayName:name}}}})
      const session = await prisma.mobileAuthSession.create({data:{userId:user.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
      nativeToken = await createMobileAccessToken(user.id,session.id)
      verifyNative = async authorization => { const actor = await authorizeMobileSocket(new Request('http://127.0.0.1/ws',{headers:{authorization}}));return actor?.userId === user.id && actor.sessionId === session.id }
      revokeNative = async () => { await prisma.mobileAuthSession.update({where:{id:session.id},data:{revokedAt:new Date()}}) }
      cleanupNative = async () => { await prisma.mobileAuthSession.deleteMany({where:{id:session.id,userId:user.id}});await prisma.profile.deleteMany({where:{userId:user.id}});await prisma.user.delete({where:{id:user.id}});await prisma.$disconnect() }
      assert.equal(await verifyNative('Bearer '+nativeToken),true)
    }
    const bridge = createNextUpgradeBridge()
    const app = next({ dev: false, hostname: '127.0.0.1', dir: fixture, ...(isolated ? { httpServer: bridge.httpServer } : {}) })
    await app.prepare()
    const handler = app.getRequestHandler()
    const server = createServer((req, res) => { void handler(req, res) })
    const wss = new WebSocketServer({ noServer: true })
    let admissions = 0
    server.on('upgrade', (req, socket, head) => {
      const path = new URL(req.url || '/', 'http://127.0.0.1').pathname
      if (isolated && isNextDevelopmentHmrUpgrade(path, false)) {
        if (!bridge.forward(req, socket, head)) socket.end()
        return
      }
      void (async () => {
        // A real asynchronous authorization wait models the production DB lookup.
        // No production user or credential is used; invalid tokens still fail closed.
        await delay(250)
        const authorization = req.headers.authorization
        const authenticated = authorization ? await verifyNative(authorization) : req.headers.cookie === 'session=browser-fixture'
        if (socket.destroyed || socket.writableEnded) return
        if (!authenticated) {
          socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
          return
        }
        if (path !== '/ws' && req.headers.authorization) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
          return
        }
        wss.handleUpgrade(req, socket, head, ws => { admissions++; ws.send('ready') })
      })().catch(() => socket.destroy())
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const origin = 'http://127.0.0.1:' + addr.port
    function connect(path: string, headers: Record<string, string>) {
      return new Promise<string>((resolve, reject) => {
        const ws = new FixtureWebSocket(origin.replace('http:', 'ws:') + path, { headers, handshakeTimeout: 10_000 })
        let settled = false
        const finish = (value: string) => { if (!settled) { settled = true; ws.terminate(); resolve(value) } }
        ws.on('message', (msg: unknown) => finish(String(msg)))
        ws.on('unexpected-response', (_req: unknown, response: IncomingMessage) => { const code = response.statusCode; response.resume(); finish(String(code)) })
        ws.on('error', () => finish('closed-before-101'))
        ws.on('close', () => finish('closed-before-101'))
        const timeout = setTimeout(() => { if (!settled) { ws.terminate(); reject(new Error('upgrade timed out')) } }, 15_000)
        ws.once('close', () => clearTimeout(timeout))
      })
    }
    try {
      // Ordinary HTTP starts Next's lazy upgrade listener; actual built middleware is active.
      const result = await fetch(origin + '/api/ready')
      assert.equal(result.status, 200)
      assert.deepEqual(await result.json(), { ok: true })
      const denied = await fetch(origin + '/ws', { redirect: 'manual' })
      assert.equal(denied.status, 307)
      if (!isolated) {
        assert.equal(server.listenerCount('upgrade'), 2)
        assert.equal(await connect('/ws', {authorization:'Bearer '+nativeToken}), 'closed-before-101')
        assert.equal(admissions, 0)
      } else {
        assert.equal(server.listenerCount('upgrade'), 1)
        assert.equal(bridge.httpServer.listenerCount('upgrade'), 1)
        assert.equal(bridge.httpServer.listening, false)
        assert.equal(await connect('/ws', {authorization:'Bearer '+nativeToken}), 'ready')
        assert.equal(await connect('/ws', {authorization:'Bearer invalid'}), '401')
        assert.equal(await connect('/ws', {}), '401')
        for (const path of paths) assert.equal(await connect(path, {cookie:'session=browser-fixture'}), 'ready')
        for (const path of paths.slice(1)) assert.equal(await connect(path, {authorization:'Bearer '+nativeToken}), '403')
        assert.equal(admissions, 5)
        if (revokeNative) { await revokeNative(); assert.equal(await connect('/ws', {authorization:'Bearer '+nativeToken,cookie:'session=browser-fixture'}), '401'); assert.equal(admissions,5) }
        // HTTP remains under original middleware and still requires a cookie.
        const again = await fetch(origin + '/ws', { redirect: 'manual' })
        assert.equal(again.status, 307)
      }
    } finally {
      for (const ws of wss.clients) ws.terminate()
      wss.close()
      server.closeAllConnections()
      const done = once(server, 'close')
      server.close()
      await done
      await app.close()
      if (cleanupNative) await cleanupNative()
    }
  }
  if (child) { assert.ok(child === 'old' || child === 'fixed'); await exercise(child === 'fixed'); return }
  try {
    execFileSync(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'build'], {cwd:fixture, env:{...process.env,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1'}, timeout: 150_000, stdio:'pipe'})
    const childEnv = {...process.env}
    delete childEnv.NODE_TEST_CONTEXT
    for (const mode of ['old','fixed']) {
      const output = execFileSync(process.execPath,['--import','tsx','--test',resolve('tests/websocket-upgrade-owner.test.ts')],{env:{...childEnv,NODE_ENV:'production',WEBSOCKET_OWNER_CHILD:mode,WEBSOCKET_OWNER_FIXTURE:fixture},timeout:40_000,encoding:'utf8',stdio:['ignore','pipe','pipe']})
      assert.match(output,/fail 0/)
      assert.match(output,/real Next HTTP warmup and upgrade middleware must not race the application socket/)
      console.info('Real built Next upgrade fixture',mode,'passed')
    }
  } finally {
    await rm(fixture, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})
