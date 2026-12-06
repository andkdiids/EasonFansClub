import assert from 'node:assert/strict'
import test from 'node:test'
import { canBrowsePack, canUsePack, nextPackState } from '../lib/sticker-pack-lifecycle'

const active = { lifecycle: 'LISTED', status: 'APPROVED', moderationStatus: 'NORMAL', assetsDisabled: false } as const

test('review approval and operational lifecycle are independent', () => {
  assert.deepEqual(nextPackState({ ...active, status: 'PENDING' }, 'delete'), { lifecycle: 'DELETED' })
  assert.deepEqual(nextPackState(active, 'delist'), { lifecycle: 'DELISTED' })
  assert.deepEqual(nextPackState({ ...active, lifecycle: 'DELISTED' }, 'relist'), { lifecycle: 'LISTED' })
  assert.equal(nextPackState({ ...active, status: 'REJECTED' }, 'relist'), null)
  assert.equal(nextPackState({ ...active, lifecycle: 'DELETED' }, 'relist'), null)
})

test('only already-added users can use a delisted pack; deleted packs cannot be used by anyone', () => {
  const delisted = { ...active, lifecycle: 'DELISTED' } as const
  assert.equal(canBrowsePack(active), true)
  assert.equal(canBrowsePack(delisted), false)
  assert.equal(canUsePack(delisted, true), true)
  assert.equal(canUsePack(delisted, false), false)
  assert.equal(canUsePack({ ...active, lifecycle: 'DELETED' }, true), false)
})

test('violating asset suppression is reversible and does not change review or lifecycle', () => {
  assert.deepEqual(nextPackState({ ...active, lifecycle: 'DELETED' }, 'disable-assets'), { assetsDisabled: true })
  assert.deepEqual(nextPackState({ ...active, assetsDisabled: true }, 'restore-assets'), { assetsDisabled: false })
  assert.equal(canUsePack({ ...active, assetsDisabled: true }, true), false)
  assert.equal(nextPackState({ ...active, assetsDisabled: true }, 'relist'), null)
})

test('ordinary deletion never revokes an already sent asset; only its separate suppression does', async () => {
  const { historicalStickerUrl } = await import('../lib/sticker-pack-history')
  const historical = { url: '/stickers/old.png', pack: { assetsDisabled: false } }
  assert.equal(historicalStickerUrl(historical), historical.url)
  assert.equal(historicalStickerUrl({ ...historical, pack: { assetsDisabled: true } }), null)
})

test('migration adds only two defaulted columns and keeps the legacy approval enum unchanged', async () => {
  const { readFileSync } = await import('node:fs')
  const sql = readFileSync('prisma/migrations/20261206213500_add_sticker_pack_lifecycle/migration.sql', 'utf8')
  assert.match(sql, /ADD COLUMN `lifecycle` ENUM\('LISTED', 'DELISTED', 'DELETED'\) NOT NULL DEFAULT 'LISTED'/)
  assert.match(sql, /ADD COLUMN `assetsDisabled` BOOLEAN NOT NULL DEFAULT false/)
  assert.doesNotMatch(sql, /\b(?:DROP|UPDATE|TRUNCATE|DELETE FROM|MODIFY)\b/i)
  const schema = readFileSync('prisma/schema.prisma', 'utf8')
  assert.match(schema, /enum StickerPackStatus \{\s*PENDING\s*APPROVED\s*REJECTED\s*\}/)
})

test('all new-content paths use the transaction eligibility guard before creating a record', async () => {
  const { readFileSync } = await import('node:fs')
  for (const [file, model] of [
    ['app/api/posts/route.ts', 'post'],
    ['app/api/posts/[postId]/replies/route.ts', 'reply'],
    ['app/api/direct-conversations/[conversationId]/messages/route.ts', 'directMessage'],
  ]) {
    const source = readFileSync(file, 'utf8')
    const checked = source.indexOf('await assertStickerUsableInWrite(tx,')
    assert.ok(checked > source.indexOf('prisma.$transaction(async (tx)'))
    assert.ok(source.indexOf('tx.' + model + '.create(', checked) > checked)
  }
})
