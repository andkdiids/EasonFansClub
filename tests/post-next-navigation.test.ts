import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { firstVisibleNextId, forumNextMode, idsAfterPost, normalizeNextPostIds, publicListSource } from '@/lib/post-next'

test('candidate selection follows the captured list and skips deleted or unavailable ids', () => {
  assert.deepEqual(idsAfterPost(['p0', 'p3', 'p2', 'p1'], 'p3'), ['p2', 'p1'])
  assert.deepEqual(idsAfterPost(['p1'], 'p1'), [])
  assert.equal(idsAfterPost(['p1'], 'other'), null)
  assert.equal(firstVisibleNextId(['expired', 'p2', 'p1'], ['p1', 'p2']), 'p2')
  assert.equal(firstVisibleNextId(['expired'], []), null)
})

test('only bounded stable IDs and public list sources can drive the next route', () => {
  assert.deepEqual(normalizeNextPostIds(['p1', 'p1', 'p2']), ['p1', 'p2'])
  assert.equal(normalizeNextPostIds(Array.from({ length: 49 }, (_, i) => 'p' + i)), null)
  assert.equal(normalizeNextPostIds(Array.from({ length: 48 }, (_, i) => 'p' + i))?.length, 48)
  assert.equal(normalizeNextPostIds(['a/b']), null)
  assert.equal(publicListSource('/me/history'), null)
  assert.equal(publicListSource('/user/12345'), null)
  assert.equal(publicListSource('https://evil.test/forum'), null)
  assert.equal(publicListSource('/forum?board=qa&sort=latest')?.search, '?board=qa&sort=latest')
})

test('forum selection preserves tab, board, query and legacy fish recommendation order', () => {
  const source = (query: string) => new URL('https://web.invalid/forum?' + query)
  assert.equal(forumNextMode(source('sort=friends'), false), 'friends')
  assert.equal(forumNextMode(source('sort=friends'), true), 'recommend')
  assert.equal(forumNextMode(source('sort=hot'), false), 'hot')
  assert.equal(forumNextMode(source('sort=hot&board=qa'), false), 'latest')
  assert.equal(forumNextMode(source('query=foo'), false), 'latest')
  const client = readFileSync('lib/post-next-client.ts', 'utf8')
  assert.match(client, /cursor: session.nextCursor, feedSeed: session.feedSeed/)
  assert.match(client, /scope: string; signal: AbortSignal/)
  assert.match(client, /generation !== forumNavigationMemory.generationFor/)
  assert.match(client, /session.nextCursor\?\.startsWith\('r2\|'\)/)
  const route = readFileSync('app/api/posts/[postId]/next/route.ts', 'utf8')
  assert.match(route, /body.scope !== scope/)
  assert.match(route, /requireRequestUser\(request\)/)
  assert.match(route, /postNextAdmission.acquire\(auth.user.id, request.signal\)/)
  assert.match(route, /orderBy: \[\{ createdAt: 'desc' \}, \{ id: 'desc' \}\]/)
  assert.match(readFileSync('app/posts/[postId]/page.tsx', 'utf8'), /next=\{user && canInteractWithPost/)
  assert.match(route, /buildPublicPostWhere\(now\)/)
  assert.match(route, /getMutualFriendIds\(auth.user.id\)/)
  assert.match(route, /private, no-store/)
})
