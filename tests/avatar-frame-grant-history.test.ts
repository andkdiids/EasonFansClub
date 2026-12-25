import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildAvatarFrameGrantHistoryQuery } from '../lib/avatar-frame-grant-history'

const search = (query: string) => buildAvatarFrameGrantHistoryQuery('frame-a', new URLSearchParams({ q: query }))

test('grant history strictly scoped to frame, matches padded UID, escapes LIKE wildcards', () => {
  assert.deepEqual(search(' #00001 ').where, { avatarFrameId: 'frame-a', User: { OR: [{ uid: 1 }] } })
  assert.deepEqual(search('00001').where.User, { OR: [{ uid: 1 }, { nickname: { contains: '00001' } }] })
  assert.deepEqual(search('%_').where.User, { OR: [{ nickname: { contains: '\\%\\_' } }] })
  assert.deepEqual(search('#99999999999').where.User, { OR: [] })
  assert.deepEqual(search(' ').where, { avatarFrameId: 'frame-a' })
  assert.equal(buildAvatarFrameGrantHistoryQuery('frame-a', new URLSearchParams({ page: '-1', pageSize: '300' })).pageSize, 50)
})

test('GET authenticates avatar-frame managers before querying; POST retains independent origin and role checks', () => {
  const src = readFileSync('app/api/admin/avatar-frames/[frameId]/grants/route.ts', 'utf8')
  const get = src.slice(src.indexOf('export async function GET'), src.indexOf('export async function POST'))
  assert.match(get, /requireAdmin\('avatar_frame_manage'\)[\s\S]*if \(!guard\.user\) return guard\.response[\s\S]*readAvatarFrameGrantHistory\(/)
  assert.match(get, /private, no-store/)
  assert.match(src.slice(src.indexOf('export async function POST')), /rejectInvalidRequestOrigin\(request\)[\s\S]*requireAdmin\('avatar_frame_manage'\)[\s\S]*grantAvatarFrameWithDb\(/)
})
