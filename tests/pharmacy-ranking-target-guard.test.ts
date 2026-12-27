import assert from 'node:assert/strict'
import test from 'node:test'
import { rankingPeriodHasStarted, rankingTargetImpact, type RankingTargetMutation } from '../lib/pharmacy-ranking-target-guard'

const a={badgeId:'a',hidden:false,limited:true},b={badgeId:'b',hidden:true,limited:false},c={badgeId:'c',hidden:false,limited:false}
const original:RankingTargetMutation={campaignId:'period',before:[a,b],frozen:[a,b],evidence:'VERIFIED'}
const now=new Date('2026-12-28T12:00:00Z')

test('formal target capture waits for effective start; draft never starts',()=>{
  assert.equal(rankingPeriodHasStarted({status:'DRAFT',startsAt:null},now),false)
  assert.equal(rankingPeriodHasStarted({status:'SCHEDULED',startsAt:new Date(now.getTime()+1)},now),false)
  assert.equal(rankingPeriodHasStarted({status:'SCHEDULED',startsAt:now},now),true)
  assert.equal(rankingPeriodHasStarted({status:'ACTIVE',startsAt:null},now),true)
})

test('only target changes require bound confirmation; frozen standard never falls with inventory',()=>{
  assert.equal(rankingTargetImpact(original,[b,a],'admin','PROBABILITY'),null)
  const impact=rankingTargetImpact(original,[b,c],'admin','UPDATE')!
  assert.deepEqual([impact.added,impact.removed,impact.changed,impact.unavailable],[1,1,0,1])
  assert.deepEqual(impact.frozen,[a,b]);assert.deepEqual(original.frozen,[a,b])
  assert.equal(rankingTargetImpact(original,[c,b],'admin','UPDATE')?.confirmation,impact.confirmation)
  for(const other of [rankingTargetImpact(original,[b,c],'other','UPDATE'),rankingTargetImpact(original,[b,c],'admin','DELETE'),rankingTargetImpact(original,[{...b,hidden:false},c],'admin','UPDATE'),rankingTargetImpact({...original,before:[a,c]},[b,c],'admin','UPDATE')])assert.notEqual(other?.confirmation,impact.confirmation)
  const unknown=rankingTargetImpact({...original,frozen:null,evidence:'HISTORICAL_INCOMPLETE'},[b,c],'admin','UPDATE')
  assert.equal(unknown?.unavailable,null)
})
