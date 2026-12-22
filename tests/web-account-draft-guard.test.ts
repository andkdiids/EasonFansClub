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

test('deferred discard runs only after a confirmed transition and not after editor changes', async () => {
  const guard = createAccountDraftGuard()
  let state: AccountDraftStatus = 'unsaved'
  let content = 'one'
  let discarded = 0
  guard.add({ ownerId: 'fixture', status: () => state, fingerprint: () => content,
    save: async () => false, discard: () => { discarded++; state = 'clean'; return true } })
  const cancelled = await guard.plan('fixture', async () => 'discard')
  assert.ok(cancelled)
  assert.equal(cancelled.valid(),true)
  assert.equal(discarded, 0)
  cancelled.cancel()
  assert.equal(discarded, 0)
  const stale = await guard.plan('fixture', async () => 'discard')
  content = 'two'
  assert.equal(stale?.valid(), false)
  assert.equal(stale?.confirm(), false)
  assert.equal(discarded, 0)
  const approved = await guard.plan('fixture', async () => 'discard')
  assert.equal(approved?.confirm(), true)
  assert.equal(discarded, 1)
})

test('retired view saves only a verified local copy for the fixed original owner', async()=>{
  const guard=createAccountDraftGuard()
  let state:AccountDraftStatus='unsaved',calls=0
  const fingerprint='original'
  let storage:string|null=null
  guard.add({ownerId:'fixture-a',status:()=>state,fingerprint:()=>fingerprint,
    save:async()=>assert.fail('retired document must not call cloud save'),
    discard:()=>assert.fail('retirement cannot discard content'),
    recoverLocal:async()=>{calls++;storage=fingerprint;state='clean';return true}
  })
  assert.equal(await guard.recoverRetired('fixture-b'),false)
  assert.equal(calls,0)
  state='busy';assert.equal(await guard.recoverRetired('fixture-a'),false)
  state='unsaved';assert.equal(await guard.recoverRetired('fixture-a'),true)
  assert.equal(storage,'original')
  assert.equal(calls,1)
  assert.equal(guard.status('fixture-a'),'clean')
})
test('conflict or changed fingerprint retains a retired editor rather than claiming recovery', async()=>{
  const guard=createAccountDraftGuard()
  let status:AccountDraftStatus='unsaved',fingerprint='before',failure=true
  guard.add({ownerId:'a',status:()=>status,fingerprint:()=>fingerprint,
    save:async()=>assert.fail('no cloud save'),discard:()=>assert.fail('no discard'),
    recoverLocal:async()=>{if(failure)return false;fingerprint='changed';status='clean';return true}
  })
  assert.equal(await guard.recoverRetired('a'),false)
  assert.equal(guard.status('a'),'unsaved')
  failure=false
  assert.equal(await guard.recoverRetired('a'),false)
})
