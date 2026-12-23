import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { readAvatarFrameGrantHistory } from '../lib/avatar-frame-grant-history'

const url = process.env.AVATAR_FRAME_GRANT_HISTORY_TEST_URL
if (process.env.NODE_ENV !== 'test' || !url || !/^mysql:\/\/[^@]+@127\.0\.0\.1:\d+\/annual_frame_recovery_fixture$/.test(url)) throw new Error('Disposable isolated MySQL only')
const prisma = new PrismaClient({ datasourceUrl: url })
const prefix = 'grant-history-qa-' + randomUUID()
const frameA = prefix + '-a'
const frameB = prefix + '-b'
const users = Array.from({ length: 26 }, (_, index) => ({
  id: prefix + '-' + index, uid: 680000 + index, username: prefix + '-u' + index, usernameNormalized: prefix + '-u' + index,
  email: prefix + '-' + index + '@example.invalid', passwordHash: 'synthetic-only',
  nickname: index === 0 ? '旧记录_小鹿' : index === 1 ? '昵称%符号' : '普通记录' + index,
}))
async function main() {
  assert.deepEqual(await prisma.$queryRaw`SELECT DATABASE() AS name`, [{ name: 'annual_frame_recovery_fixture' }])
  await prisma.user.createMany({ data: users })
  await prisma.avatarFrame.createMany({ data: [frameA, frameB].map(id => ({ id, name: id, imageUrl: '/fixture.png' })) })
  await prisma.userAvatarFrame.createMany({ data: users.map((user, index) => ({
    id: prefix + '-' + String(index).padStart(2,'0'), userId: user.id, avatarFrameId: index === 25 ? frameB : frameA,
    sourceType: 'ADMIN_GRANT', grantedAt: new Date(index === 0 ? '2026-12-01T01:02:00Z' : '2026-12-22T01:02:00Z'),
  })) })
  const read = (params: Record<string, string> = {}) => readAvatarFrameGrantHistory(prisma, frameA, new URLSearchParams(params))
  const page1 = await read()
  const page2 = await read({ page: '2' })
  assert.deepEqual(page1.pagination, { page: 1, pageSize: 20, total: 25, totalPages: 2 })
  assert.deepEqual(page2.pagination, { page: 2, pageSize: 20, total: 25, totalPages: 2 })
  assert.equal(new Set([...page1.grants, ...page2.grants].map(row => row.uid)).size, 25)
  assert.equal(page2.grants.at(-1)?.uid, users[0].uid)
  assert.equal((await read({ page: '999' })).pagination.page, 2)
  assert.equal((await read({ q: '#0680000' })).grants[0].uid, users[0].uid)
  assert.equal((await read({ q: '小鹿' })).grants[0].grantedAt, '2026-12-01T01:02:00.000Z')
  assert.deepEqual((await read({ q: '%' })).grants.map(row => row.uid), [users[1].uid])
  assert.deepEqual((await read({ q: '_' })).grants.map(row => row.uid), [users[0].uid])
  assert.equal((await read({ q: '#680025' })).pagination.total, 0)
  assert.equal((await read({ page: '99', q: 'not found' })).pagination.page, 1)
  console.log('actual MySQL: 25 historical rows; exact UID and old nickname; escaped %/_; stable pages; linked frame only')
}
main().finally(async () => {
  await prisma.userAvatarFrame.deleteMany({ where: { avatarFrameId: { in: [frameA, frameB] } } })
  await prisma.avatarFrame.deleteMany({ where: { id: { in: [frameA, frameB] } } })
  await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
  await prisma.$disconnect()
}).catch(error => { console.error(error); process.exitCode = 1 })
