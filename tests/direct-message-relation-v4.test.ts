import assert from 'node:assert/strict'
import test from 'node:test'
import { decideMessagePermission } from '../lib/direct-message-relation-policy'
const base={blocked:false,active:true,following:false,followedBy:false,openingUsed:false,peerHasConsented:false}
const cases=[
 ['stranger',{},'DENIED','NOT_FRIEND'],
 ['one-way follower opening',{following:true},'FIRST',null],
 ['one-way follower quota exhausted',{following:true,openingUsed:true},'DENIED','QUOTA_USED'],
 ['recipient replies without following',{followedBy:true,openingUsed:true},'NORMAL',null],
 ['recipient proactively sends to fan',{followedBy:true},'NORMAL',null],
 ['follower after recipient reply',{following:true,openingUsed:true,peerHasConsented:true},'NORMAL',null],
 ['fan receives proactive message before quota',{following:true,peerHasConsented:true},'NORMAL',null],
 ['mutual',{following:true,followedBy:true,openingUsed:true},'NORMAL',null],
 ['no edge after prior conversation',{peerHasConsented:true,openingUsed:true},'DENIED','NOT_FRIEND'],
 ['blocked mutual',{following:true,followedBy:true,blocked:true},'DENIED','BLOCKED'],
 ['blocked follower with prior reply',{following:true,peerHasConsented:true,blocked:true},'DENIED','BLOCKED'],
 ['inactive pair',{followedBy:true,active:false},'DENIED','BLOCKED'],
] as const
for(const [label, facts, mode, code] of cases) test(label,()=>{const r=decideMessagePermission({...base,...facts});assert.equal(r.mode,mode);assert.equal(r.allowed,mode!=='DENIED');if(!r.allowed)assert.equal(r.code,code)})