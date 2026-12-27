import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { buildContentImageInventoryRows, createContentImageInventoryObserver, type MediaUploadObservation } from '../lib/media-object-inventory'

const owner='fixture-owner', family='d1c905c1-4002-41bd-83b7-cac48b885ac0'
const prefix='content/'+owner+'/'+family+'/'
function fixture():MediaUploadObservation[]{
  return ['source.webp','thumb-md.webp','card.webp','large.webp'].map(object=>({
    backend:'COS',bucket:'synthetic-1234567890',region:'ap-guangzhou',objectKey:prefix+object,
    sha256:createHash('sha256').update(object).digest('hex'),bytes:100,contentType:'image/webp',
  }))
}

test('inventory derives exact four role identities, independent of completion order',()=>{
  const rows=buildContentImageInventoryRows(owner,family,fixture())
  assert.deepEqual(rows.map(r=>r.role),['SOURCE','THUMB_MD','CARD','LARGE'])
  assert.equal(new Set(rows.map(r=>r.id)).size,4)
  assert.deepEqual(rows,buildContentImageInventoryRows(owner,family,fixture().reverse()))
  assert.ok(rows.every(r=>r.producer==='CONTENT_IMAGE_WEBP' && r.id.length===64 && !('deleteAllowed' in r)))
})
test('inventory fails closed for incomplete, foreign, spoofed or inconsistent observations',()=>{
  const source=fixture()
  for(const observations of [
    source.slice(0,3),
    [source[0],...source.slice(0,3)],
    [{...source[0],objectKey:prefix+'source.webp?signature=secret'},...source.slice(1)],
    [{...source[0],objectKey:prefix+'../source.webp'},...source.slice(1)],
    [{...source[0],objectKey:'content/other/'+family+'/source.webp'},...source.slice(1)],
    [{...source[0],sha256:'unknown'},...source.slice(1)],
    [{...source[0],bytes:NaN},...source.slice(1)],
    [{...source[0],bytes:0},...source.slice(1)],
    [{...source[0],bucket:'another-bucket'},...source.slice(1)],
    [{...source[0],region:'ap-other'},...source.slice(1)],
    [{...source[0],contentType:'video/mp4'},...source.slice(1)],
  ])assert.throws(()=>buildContentImageInventoryRows(owner,family,observations),/INVALID_CONTENT_MEDIA_OBSERVATIONS/)
  assert.throws(()=>buildContentImageInventoryRows('other',family,source),/INVALID_CONTENT_MEDIA_OBSERVATIONS/)
  assert.throws(()=>buildContentImageInventoryRows(owner,'not-a-generation',source),/INVALID_CONTENT_MEDIA_OBSERVATIONS/)
})
test('observation admits at most two actual transactions, skips overload without queuing, and releases only on settlement',async()=>{
  const observe=createContentImageInventoryObserver()
  let entered=0,release!:()=>void
  const gate=new Promise<void>(r=>{release=r})
  const rows=buildContentImageInventoryRows(owner,family,fixture())
  const db={
    $transaction:async (op:(tx:unknown)=>Promise<number>,options:unknown)=>{
      entered++
      assert.deepEqual(options,{maxWait:250,timeout:1000,isolationLevel: 'ReadCommitted'})
      await gate
      return op({$queryRaw:async()=>rows,mediaObjectInventory:{createMany:async()=>{throw new Error('immutable replay must not insert')}}})
    }
  } as unknown as Parameters<typeof observe>[0]
  const first=observe(db,owner,family,fixture()),second=observe(db,owner,family,fixture())
  assert.equal(await observe(db,owner,family,fixture()),'busy')
  assert.equal(entered,2)
  release()
  assert.deepEqual(await Promise.all([first,second]),['recorded','recorded'])
  assert.equal(await observe(db,owner,family,fixture()),'recorded')
})
test('caller deadline does not free blocked transaction admission slots',async()=>{
  const observe=createContentImageInventoryObserver()
  let entered=0,release!:()=>void
  const gate=new Promise<void>(r=>{release=r})
  const rows=buildContentImageInventoryRows(owner,family,fixture())
  const db={$transaction:async (op:(tx:unknown)=>Promise<number>)=>{
    entered++;await gate
    return op({$queryRaw:async()=>rows,mediaObjectInventory:{createMany:async()=>{throw new Error('immutable replay must not insert')}}})
  }} as unknown as Parameters<typeof observe>[0]
  const start=Date.now()
  const first=observe(db,owner,family,fixture()),second=observe(db,owner,family,fixture())
  assert.deepEqual(await Promise.all([first,second]),['unavailable','unavailable'])
  assert.ok(Date.now()-start<3000)
  assert.equal(await observe(db,owner,family,fixture()),'busy');assert.equal(entered,2)
  release()
  await new Promise(r=>setImmediate(r))
  assert.equal(await observe(db,owner,family,fixture()),'recorded')
})