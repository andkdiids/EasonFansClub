import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { AsyncLocalStorage } from 'node:async_hooks'
import { runInThisContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import sharp from 'sharp'
import { NextResponse } from 'next/server'
import * as pngUpload from '../lib/avatar-frame-effect-png-upload'
import * as receipt from '../lib/avatar-frame-effect-png-receipt'
import * as config from '../lib/avatar-frame-effects'
import * as frame from '../lib/avatar-frame'
import * as admin from '../lib/avatar-frame-admin'
import * as dynamicBoundary from '../lib/dynamic-image-upload-boundary'
import * as dynamicValidation from '../lib/dynamic-image-original-validation'
import * as gifReceipt from '../lib/avatar-frame-gif-receipt'
import { ImageNormalizeError } from '../lib/image-webp'
import * as validation from '../lib/avatar-frame-image-validation'

type Handler = (request: Request, context: { params: Promise<{ frameId: string }> }) => Promise<Response>
type Handlers = Record<string, Handler>
const nodeRequire = createRequire(import.meta.url)
function load(path: string, dependencies: Record<string, unknown>): Handlers {
  const { outputText, diagnostics } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true,
  })
  assert.deepEqual(diagnostics, [])
  const exports: Handlers = {}
  const require = (id: string) => {
    if (Object.hasOwn(dependencies, id)) return dependencies[id]
    if (['node:crypto', 'node:fs/promises', 'node:os', 'node:path'].includes(id)) return nodeRequire(id)
    throw new Error('Unapproved fixture dependency: ' + id)
  }
  runInThisContext('(function(exports,require){' + outputText + '\n})', { filename: path })(exports, require)
  return exports
}

test('isolated HTTP invokes actual upload, admin create and patch handlers with original PNG bytes', { timeout: 30_000 }, async t => {
  const env = ['JWT_SECRET', 'AVATAR_FRAME_EFFECT_PNG_UPLOAD'] as const
  const prior = env.map(key => process.env[key])
  process.env.JWT_SECRET = 'fixture-only-frame-overlay-secret-0123456789'
  process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD = '1'
  t.after(() => env.forEach((key, i) => prior[i] === undefined ? delete process.env[key] : process.env[key] = prior[i]))
  const requests = new AsyncLocalStorage<Request>()
  const images = new Map<string, Buffer>()
  const getCosUrl = (key: string) => 'https://qa-overlay-123.cos.ap-guangzhou.myqcloud.com/' + key
  const storage = {
    getCosUrl, missingCosConfig: () => [] as string[],
    uploadToCos: async ({key,body}: {key:string;body:Buffer}) => { images.set(key,body); return getCosUrl(key) },
    describeCosError: (error:unknown) => String(error),
    uploadFrameEffectPngFileToCos: async (key: string, path: string, bytes: number) => {
      const data = await readFile(path)
      assert.equal(data.length, bytes)
      assert.equal(images.has(key), false)
      images.set(key, data)
      return getCosUrl(key)
    },
    deleteFromCos: () => { throw new Error('Fixture must not delete a base frame') },
  }
  const security = {
    rejectInvalidRequestOrigin: (request: Request) => request.headers.get('origin') === new URL(request.url).origin ? null : new Response(null, { status: 403 }),
    requireAdmin: async (permission: string) => {
      assert.equal(permission, 'avatar_frame_manage')
      const id = requests.getStore()?.headers.get('x-fixture-user')
      return id === 'admin' || id === 'other-admin' ? { user: { id } } : { response: new Response(null, { status: id ? 403 : 401 }) }
    },
    sanitizeText: (raw: unknown, limit: number) => typeof raw === 'string' ? raw.trim().slice(0, limit) : '',
  }
  let row: Record<string, unknown> | null = null
  const db = { avatarFrame: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      assert.equal(row, null)
      row = { ...data, id: 'fixture-frame', createdAt: new Date(), updatedAt: new Date(), officialOffer: null, MarketProduct: null }
      return row
    },
    findUnique: async () => row,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      assert.ok(row)
      row = { ...row, ...data }
      return row
    },
  }, frameMarketProduct: { findUnique: async () => null } }
  const parser = load('lib/avatar-frame-effects-server.ts', {
    '@/lib/tencent-cos': storage, './avatar-frame-effects': config, './avatar-frame-effect-png-receipt': receipt,
  })
  const dependencies = {
    'next/server': { NextResponse }, '@/lib/security': security, '@/lib/tencent-cos': storage,
    '@/lib/avatar-frame-effect-png-upload': pngUpload, '@/lib/avatar-frame-effect-png-receipt': receipt,
    '@/lib/avatar-frame-effects-server': parser, '@/lib/prisma': { prisma: db }, '@/lib/avatar-frame': frame,
    '@/lib/dynamic-image-upload-boundary': dynamicBoundary, '@/lib/dynamic-image-original-validation': dynamicValidation, '@/lib/avatar-frame-gif-receipt': gifReceipt, '@/lib/image-webp': { ImageNormalizeError },
    '@/lib/avatar-frame-image-validation': validation, '@/lib/avatar-frame-admin': admin, '@/lib/avatar-frame-service': {},
    '@/lib/avatar-frame-market': {},
  }
  const upload = load('app/api/admin/avatar-frames/effect-png/route.ts', dependencies)
  const particleUpload = load('app/api/admin/avatar-frames/upload/route.ts', dependencies)
  const create = load('app/api/admin/avatar-frames/route.ts', dependencies)
  const patch = load('app/api/admin/avatar-frames/[frameId]/route.ts', dependencies)
  const server = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const request = new Request('http://' + req.headers.host + req.url, {
        method: req.method, headers: req.headers as HeadersInit, body: Buffer.concat(chunks),
      })
      const handler = req.url?.endsWith('/effect-png') ? upload.POST : req.url?.endsWith('/upload') ? particleUpload.POST : req.method === 'PATCH' ? patch.PATCH : create.POST
      const response = await requests.run(request, () => handler(request, { params: Promise.resolve({ frameId: 'fixture-frame' }) }))
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      res.writeHead(500)
      res.end(String(error))
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const base = origin + '/api/admin/avatar-frames'
  const headers = { origin, 'x-fixture-user': 'admin' }
  const png = await sharp({ create: { width: 768, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await sharp({ create: { width: 32, height: 40, channels: 4, background: { r: 255, g: 30, b: 10, alpha: 0.7 } } }).png().toBuffer(), top: 30, left: 70 }]).png().toBuffer()
  const sendPng = (h: Record<string, string>) => fetch(base + '/effect-png', { method: 'POST', headers: { ...h, 'content-type': 'image/png' }, body: new Uint8Array(png) })
  assert.equal((await sendPng({ origin })).status, 401)
  assert.equal((await sendPng({ ...headers, 'x-fixture-user': 'member' })).status, 403)
  assert.equal((await sendPng({ ...headers, origin: 'https://foreign.invalid' })).status, 403)
  process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD = '0'
  assert.equal((await sendPng(headers)).status, 404)
  process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD = '1'
  const incoming = await sendPng(headers)
  assert.equal(incoming.status, 201, await incoming.clone().text())
  const uploaded = await incoming.json()
  assert.equal(uploaded.width, 768)
  assert.equal(uploaded.height, 256)
  assert.equal(uploaded.hasTransparentPixels, true)
  assert.equal(images.size, 1)
  assert.deepEqual([...images.values()][0], png)
  const layer = { id: 'wide', assetUrl: uploaded.imageUrl, sourceWidth: uploaded.width, sourceHeight: uploaded.height, offsetX: -20, scale: 0.8, uploadReceipt: uploaded.uploadReceipt }
  const effects = { enabled: true, effects: [{ type: 'COIN_RISE', count: 1 }], pngOverlays: [layer] }
  const body = { name: 'Synthetic frame', imageUrl: getCosUrl('avatar-frames/fixture.png'), storageKey: 'avatar-frames/fixture.png', frameScale: 1, effects }
  const save = (method: 'POST' | 'PATCH', input: object, user = 'admin') => fetch(base + (method === 'PATCH' ? '/fixture-frame' : ''), { method, headers: { ...headers, 'x-fixture-user': user, 'content-type': 'application/json' }, body: JSON.stringify(input) })
  assert.equal((await save('POST', body, 'other-admin')).status, 400)
  assert.equal((await save('POST', { ...body, effects: { ...effects, pngOverlays: [{ ...layer, sourceHeight: 512 }] } })).status, 400)
  assert.equal(row, null)
  const created = await save('POST', body)
  assert.equal(created.status, 201, await created.clone().text())
  const output = await created.json()
  assert.equal(output.frame.effects.pngOverlays[0].sourceWidth, 768)
  assert.equal(output.frame.effects.pngOverlays[0].sourceHeight, 256)
  assert.equal(output.frame.effects.pngOverlays[0].offsetX, -20)
  assert.equal(JSON.stringify(row).includes('uploadReceipt'), false)
  assert.equal(JSON.stringify(output).includes('uploadReceipt'), false)
  const legacy = await save('PATCH', { name: 'Renamed fixture', effects: { enabled: true, effects: effects.effects } })
  assert.equal(legacy.status, 200, await legacy.clone().text())
  assert.deepEqual((await legacy.json()).frame.effects.pngOverlays, output.frame.effects.pngOverlays)
  process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD = '0'
  const changed = await save('PATCH', { effects: { ...effects, pngOverlays: [{ ...output.frame.effects.pngOverlays[0], offsetX: 12 }] } })
  assert.equal(changed.status, 200, await changed.clone().text())
  assert.equal((await changed.json()).frame.effects.pngOverlays[0].offsetX, 12)
  assert.equal(images.size, 1)
  const particle = async (file:Buffer, purpose='particle', h:Record<string,string>=headers) => {
    const data=new FormData(); data.set('file',new Blob([new Uint8Array(file)],{type:'image/png'}),'fixture.png'); data.set('purpose',purpose)
    return fetch(base+'/upload',{method:'POST',headers:h,body:data})
  }
  const make = (width:number,height:number,alpha:number) => sharp({create:{width,height,channels:4,background:{r:255,g:40,b:80,alpha}}}).png().toBuffer()
  const tall=await make(665,806,.5), taller=await make(832,1009,.5), square=await make(256,256,.5)
  assert.equal((await particle(tall,'frame')).status,422)
  assert.equal((await particle(tall,'particle',{origin})).status,401)
  assert.equal((await particle(tall,'particle',{...headers,'x-fixture-user':'member'})).status,403)
  assert.equal((await particle(tall,'particle',{...headers,origin:'https://outside.invalid'})).status,403)
  assert.equal((await particle(await make(665,806,1))).status,422)
  assert.equal((await particle(await make(2049,128,.5))).status,422)
  assert.equal((await particle(await make(128,2049,.5))).status,422)
  assert.equal((await particle(Buffer.alloc(524289))).status,413)
  assert.equal((await particle(Buffer.from('invalid PNG'))).status,415)
  assert.equal(images.size,1)
  const old=await particle(square); assert.equal(old.status,200); const oldAsset=await old.json()
  const configured={type:'COIN_RISE',count:4,speed:2,offsetX:13,offsetY:-5,assetUrl:oldAsset.imageUrl}
  const oldSave=await save('PATCH',{effects:{enabled:true,effects:[configured]}}); assert.equal(oldSave.status,200)
  const original=(await oldSave.json()).frame.effects
  for(const [file,width,height] of [[tall,665,806],[taller,832,1009]] as const){
    const res=await particle(file); assert.equal(res.status,200,await res.clone().text()); const asset=await res.json()
    assert.deepEqual([asset.width,asset.height],[width,height]); assert.deepEqual(images.get(asset.storageKey),file)
    const updated=await save('PATCH',{effects:{...original,effects:[{...original.effects[0],assetUrl:asset.imageUrl}]}})
    assert.equal(updated.status,200,await updated.clone().text()); const actual=(await updated.json()).frame.effects
    assert.deepEqual(actual.effects[0],{...original.effects[0],assetUrl:asset.imageUrl})
    assert.deepEqual(actual.pngOverlays,original.pngOverlays)
  }
  assert.equal(images.size,4)
})
