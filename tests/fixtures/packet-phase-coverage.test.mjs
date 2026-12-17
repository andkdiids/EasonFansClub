
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {normalizeCoverage,verifyCoverage} from './packet-phase-coverage.mjs'
test('coverage requires all three known operations, null schema emitted for diagnosis only',async()=>{
 const cases={'good':[{},{'digest:fixture:notifications':1},{'digest:fixture:notifications':3},{'digest:fixture:notifications':3,'digest:fixture:forum':2}],
 'nullschema':[{},{'digest:null-schema:notifications':1},{'digest:null-schema:notifications':3},{'digest:null-schema:notifications':3,'prepared:not-applicable:forum':1}],
 'unobserved':[null,null,null,null]};
 for(const [name,snap] of Object.entries(cases)){
  const stages=[]
  const data=await verifyCoverage({snapshot:async()=>snap.shift(),preparedRead:async()=>stages.push('prepared'),notificationRead:async()=>stages.push('notification'),forumRead:async()=>stages.push('forum')});
  assert.deepEqual(stages,['prepared','notification','forum']); assert.equal(data.covered,name==='good');
  if(name==='unobserved')assert.equal(data.prepared,null)
 }
});
test('coverage normalizer drops unknown or sensitive values',()=>assert.deepEqual(normalizeCoverage([{source:'digest',scope:'fixture',family:'forum',requests:2n,raw:'omit'},
{source:'raw sql',scope:'fixture',family:'forum',requests:'4'}]),{'digest:fixture:forum':2}));
