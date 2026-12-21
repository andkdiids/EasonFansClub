import assert from 'node:assert/strict'
import test from 'node:test'
import { createAccountDraftGuard, type AccountDraftStatus } from '../lib/web-account-draft-guard'

test('switching requires a confirmed draft save, explicit discard or cancel', async () => {
  const guard = createAccountDraftGuard()
  let state: AccountDraftStatus = 'unsaved'
  let saves = 0
  guard.add({
    ownerId: 'fixture-a', status: () => state,
    save: async () => { saves++; if (saves === 1) return false; state = 'clean'; return true },
    discard: () => { state = 'clean'; return true },
  })
  assert.equal(await guard.prepare('fixture-b', async () => 'save'), false)
  assert.equal(await guard.prepare('fixture-a', async () => 'cancel'), false)
  assert.equal(saves, 0)
  assert.equal(await guard.prepare('fixture-a', async () => 'save'), false)
  assert.equal(await guard.prepare('fixture-a', async () => 'save'), true)
  state = 'unsaved'
  assert.equal(await guard.prepare('fixture-a', async () => 'discard'), true)
})

test('a newly opened editor or concurrent transition invalidates a previously approved switch', async () => {
  const guard = createAccountDraftGuard()
  let resolve!: (choice: 'save') => void
  const draft = { ownerId: 'fixture-a', status: () => 'unsaved' as const,
    save: async () => assert.fail('do not save from a stale screen'), discard: () => false }
  guard.add(draft)
  const pending = guard.prepare('fixture-a', () => new Promise((done) => { resolve = done }))
  assert.equal(await guard.prepare('fixture-a', async () => 'discard'), false)
  guard.add(draft)
  resolve('save')
  assert.equal(await pending, false)
})
