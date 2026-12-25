import './fixtures/next-request-test-bootstrap'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PUT } from '../app/api/posts/[postId]/recovery-draft/route'
import { parseRejectedPostRecoveryScope } from '../lib/rejected-post-retention'

test('recovery HTTP entry is private, disabled by default and rejects explicit cross-site entry', async () => {
  const old = process.env.POST_REJECTION_RETENTION_ENABLED
  const context = { params: Promise.resolve({ postId: 'post' }) }
  const build = () => new Request('http://localhost:3000/api/posts/post/recovery-draft', {
    method: 'PUT', headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, body: '{}',
  })
  try {
    delete process.env.POST_REJECTION_RETENTION_ENABLED
    const disabled = await PUT(build(), context)
    assert.equal(disabled.status, 404)
    assert.equal(disabled.headers.get('cache-control'), 'private, no-store')
    process.env.POST_REJECTION_RETENTION_ENABLED = 'true'
    assert.equal((await PUT(build(), context)).status, 403)
  } finally {
    if (old === undefined) delete process.env.POST_REJECTION_RETENTION_ENABLED
    else process.env.POST_REJECTION_RETENTION_ENABLED = old
  }
})

test('stale or malformed cycle/version metadata cannot be silently normalized', () => {
  const scope = { postUpdatedAt: '2026-12-16T00:00:00.000Z', rejectedAt: '2026-12-16T00:01:00.000Z',
    noticeCommittedAt: '2026-12-16T00:01:01.000Z', version: 1 }
  assert.deepEqual(parseRejectedPostRecoveryScope(scope), scope)
  assert.deepEqual(parseRejectedPostRecoveryScope({ ...scope, version: null }), { ...scope, version: null })
  for (const version of [0, -1, 1.2, '1', Infinity, undefined]) assert.equal(parseRejectedPostRecoveryScope({ ...scope, version }), null)
  assert.equal(parseRejectedPostRecoveryScope({ ...scope, rejectedAt: '2026-12-32T00:00:00.000Z' }), null)
})

test('save is explicit, cold open restores the checked snapshot, and only a committed resubmit consumes it', () => {
  const editor = readFileSync('app/posts/[postId]/edit/page.tsx', 'utf8')
  const form = readFileSync('components/PostEditForm.tsx', 'utf8')
  const edit = readFileSync('app/api/posts/[postId]/route.ts', 'utf8')
  const review = readFileSync('app/api/admin/posts/review/route.ts', 'utf8')
  assert.match(editor, /loadRejectedPostRecovery\(prisma, \{[\s\S]*?authorId: user\.id/)
  assert.match(editor, /initialTitle=\{saved\?\.title \?\? post\.title\}/)
  assert.match(form, /type="button" onClick=\{saveRecoveryDraft\}/)
  assert.match(form, /res\.ok && response\?\.status === 'saved'/)
  assert.match(edit, /FOR UPDATE[\s\S]*?lockedExisting[\s\S]*?draftVersion !== recovery\.version[\s\S]*?const updatedPost = await tx\.post\.update[\s\S]*?tx\.postRejectionRetention\.deleteMany/)
  assert.match(review, /tx\.postRejectionRetention\.updateMany\(\{ where: \{ postId \}, data: \{ nextEligibleAt: null \} \}\)/)
})