import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadCommunityOptionalUpdate } from '../lib/community-optional-update'
import { documentRecoveryReference, safeDocumentErrorDigest } from '../lib/document-recovery-reference'

test('community preserves normal announcement and falls back only on transient failure or timeout', async () => {
  const update = { title: 'Synthetic announcement' }
  assert.equal(await loadCommunityOptionalUpdate(async () => update), update)
  assert.equal(await loadCommunityOptionalUpdate(async () => { throw Object.assign(new Error('private detail'), { code: 'P1017' }) }), null)
  assert.equal(await loadCommunityOptionalUpdate(() => new Promise<never>(() => {}), 5), null)
  await assert.rejects(loadCommunityOptionalUpdate(async () => { throw new TypeError('programming error') }), /programming error/)
  const source = readFileSync('app/community/page.tsx', 'utf8')
  assert.match(source, /const user = await getCurrentUser\(\)[\s\S]*if \(!user\) redirect[\s\S]*loadCommunityOptionalUpdate\(getHomeUpdate\)/)
})

test('only validated opaque digest or static route/time is shown, never raw error or private path', () => {
  assert.equal(safeDocumentErrorDigest('1234567890'), '1234567890')
  assert.equal(documentRecoveryReference('AB12cd45', '/private/id', new Date(0)), 'E-ab12cd45')
  assert.equal(documentRecoveryReference('sensitive message with token', '/community', new Date(0)), 'community 1970-01-01T00:00:00.000Z')
  assert.equal(documentRecoveryReference(null, '/users/private-id', new Date(0)), 'page 1970-01-01T00:00:00.000Z')
  for (const path of ['app/error.tsx', 'app/global-error.tsx']) {
    const source = readFileSync(path, 'utf8')
    assert.match(source, /safeDocumentErrorDigest\(error.digest\)/)
    assert.doesNotMatch(source, /error\.message|error\.stack/)
  }
})
