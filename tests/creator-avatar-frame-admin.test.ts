import assert from 'node:assert/strict'
import Module from 'node:module'
import test from 'node:test'

test('creator frame route preserves entitlement and refuses one-sided image replacement', async () => {
  const submitted = { storageKey: 'original-private.png' }
  const ownership = { id: 'held', expiresAt: new Date('2027-01-01') }
  const history = { id: 'exchange', amount: 74 }
  const definition = { id: 'frame', storageKey: 'original-published.png', imageUrl: 'https://qa.invalid/original.png',
    status: 'ACTIVE', createdAt: new Date(), updatedAt: new Date() }
  const listing = { id: 'product', creatorId: 'creator', listed: true, violationDisabled: false }
  const render = () => ({ ...definition, MarketProduct: listing })
  const audit: string[] = [], locks: string[] = []
  const db = {
    avatarFrame: {
      findUnique: async () => ({ ...definition }),
      findUniqueOrThrow: async () => render(),
      update: async ({ data }: { data: object }) => { Object.assign(definition, data); return render() },
      delete: async () => assert.fail('must not delete creator definitions'),
    },
    frameMarketProduct: {
      findUnique: async () => ({ ...listing, AvatarFrame: { ...definition } }),
      update: async ({ data }: { data: object }) => { Object.assign(listing, data) },
    },
    adminActionLog: { create: async ({ data }: { data: { action: string } }) => { audit.push(data.action) } },
    $queryRaw: async (strings: TemplateStringsArray) => { locks.push(strings.join('?')) },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(db),
  }
  let permitted = false
  const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown }
  const previous = loader._load
  loader._load = function (name, ...rest) {
    if (name === '@/lib/prisma') return { prisma: db }
    if (name === '@/lib/security') return {
      rejectInvalidRequestOrigin: () => null,
      requireAdmin: async (permission: string) => {
        assert.equal(permission, 'avatar_frame_manage')
        return permitted ? { user: { id: 'admin' } } : { response: new Response(null, { status: 403 }) }
      },
    }
    if (name === '@/lib/tencent-cos') return { deleteFromCos: async () => assert.fail('no original COS removal'),
      getCosUrl: (key: string) => 'https://qa.invalid/' + key }
    if (name === '@/lib/avatar-frame-market') return { withFrameTransactionRetry: (fn: () => Promise<unknown>) => fn() }
    return previous.call(this, name, ...rest)
  }
  const { PATCH, DELETE } = await import('../app/api/admin/avatar-frames/[frameId]/route').finally(() => { loader._load = previous })
  const context = { params: Promise.resolve({ frameId: 'frame' }) }
  const send = (input: object, method = 'PATCH') => (method === 'DELETE' ? DELETE : PATCH)(
    new Request('https://qa.invalid/admin', { method, body: JSON.stringify(input) }), context)
  assert.equal((await send({ marketListed: false })).status, 403)
  permitted = true
  assert.equal((await send({ marketListed: false })).status, 200)
  assert.equal(listing.listed, false)
  assert.equal(definition.status, 'ACTIVE')
  assert.deepEqual(locks.map(sql => sql.match(/FROM (\w+)/)?.[1]), ['User', 'User', 'FrameMarketProduct'])
  const storageKey = 'avatar-frames/2026-12/12345678-1234-1234-1234-123456789012.png'
  assert.equal((await send({ imageUrl: 'https://external.invalid/asset.png', storageKey })).status, 409)
  assert.equal((await send({ imageUrl: 'https://qa.invalid/' + storageKey, storageKey })).status, 409)
  assert.equal((await send({ frameScale: 1.2 })).status, 200)
  assert.equal(definition.storageKey, 'original-published.png')
  assert.equal((await send({ confirm: true }, 'DELETE')).status, 409)
  listing.violationDisabled = true
  assert.equal((await send({ marketListed: true })).status, 409)
  assert.deepEqual(audit, ['FRAME_PRODUCT_UNLISTED', 'FRAME_PRODUCT_RENDER_UPDATED'])
  assert.equal(submitted.storageKey, 'original-private.png')
  assert.equal(ownership.expiresAt.toISOString(), '2027-01-01T00:00:00.000Z')
  assert.equal(history.amount, 74)
})
