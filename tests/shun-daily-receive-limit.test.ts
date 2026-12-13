import assert from 'node:assert/strict'
import test from 'node:test'
import { SHUN_DAILY_RECEIVE_LIMIT, shunReceiveDayWindow, shunReceiveQuotaUsed, tallyChallengeReceiptSeats } from '../lib/shun-daily-receive-limit'

test('daily receive limit uses Beijing midnight and the shared seven-slot limit', () => {
  const w = shunReceiveDayWindow('2026-12-12')
  assert.equal(w.gte.toISOString(), '2026-12-11T16:00:00.000Z')
  assert.equal(w.lt.toISOString(), '2026-12-12T16:00:00.000Z')
  assert.equal(SHUN_DAILY_RECEIVE_LIMIT, 7)
})

test('only the target seat may reserve and count toward incoming quota', () => {
  const ids = new Set(['first','second'])
  const rows = [
    {actorId:'first',targetId:'second',status:'WAITING',actorDelta:null,targetDelta:null},
    {actorId:'first',targetId:'second',status:'SETTLED',actorDelta:7,targetDelta:-7},
    {actorId:'first',targetId:'other',status:'SETTLED',actorDelta:-4,targetDelta:7},
    {actorId:'first',targetId:'second',status:'SETTLED',actorDelta:7,targetDelta:7},
    {actorId:'first',targetId:'second',status:'CANCELLED',actorDelta:0,targetDelta:0},
  ]
  const counts=tallyChallengeReceiptSeats(ids,rows)
  assert.deepEqual(Object.fromEntries(counts.actual),{second:1})
  assert.deepEqual(Object.fromEntries(counts.pending),{second:1})
  assert.equal(shunReceiveQuotaUsed(counts,'second'),2)
  assert.equal(shunReceiveQuotaUsed(counts,'other'),0)
  assert.equal(shunReceiveQuotaUsed(counts,'first'),0)
})

import { readShunDailyReceiveQuota } from '../lib/shun-daily-receive-limit'
import type { Prisma } from '@prisma/client'

test('ordinary, defense and target challenge losses share capacity; reversal history does not', async () => {
  const tx = {
    shunMasterRound: { groupBy: async () => [{ victimId:'target',_count:{_all:3} }] },
    shunItemRoundEffect: { findMany: async () => { assert.fail('Revenge history must not be queried for incoming quota') } },
    shunDefenseReceipt: { groupBy: async () => [{ actorId:'target',_count:{_all:1} }] },
    shunExclusiveChallenge: { findMany: async () => [
      { actorId:'other',targetId:'target',status:'SETTLED',actorDelta:14,targetDelta:-7 },
      { actorId:'target',targetId:'third',status:'TIMED_OUT',actorDelta:-7,targetDelta:7 },
      { actorId:'another',targetId:'target',status:'SETTLED',actorDelta:7,targetDelta:7 },
    ] },
  } as unknown as Prisma.TransactionClient
  const result=await readShunDailyReceiveQuota(tx,'2026-12-12',['target'],{exclusive:true})
  assert.equal(shunReceiveQuotaUsed(result,'target'),5)
  assert.equal(result.actual.get('target'),5)
  assert.equal(result.pending.get('target'),undefined)
})
