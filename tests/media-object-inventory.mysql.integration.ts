import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { recordContentImageInventory, createContentImageInventoryObserver, type MediaUploadObservation } from '../lib/media-object-inventory'

const url=process.env.MEDIA_INVENTORY_MYSQL_FIXTURE_URL
const owner='fixture-owner',family='d1c905c1-4002-41bd-83b7-cac48b885ac0'
function observations(bucket='synthetic-1234567890'):MediaUploadObservation[]{
  return ['source.webp','thumb-md.webp','card.webp','large.webp'].map(object=>({
    backend:'COS',bucket,region:'ap-guangzhou',objectKey:'content/'+owner+'/'+family+'/'+object,
    sha256:createHash('sha256').update(object).digest('hex'),bytes:100,contentType:'image/webp',
  }))
}
test('real MySQL records one complete immutable family across concurrent replays; conflicts cannot overwrite', {skip:!url,timeout:30000},async()=>{
  const parsed=new URL(url!)
  assert.equal(parsed.protocol,'mysql:')
  assert.equal(parsed.hostname,'127.0.0.1')
  assert.equal(parsed.port,'33691')
  assert.equal(parsed.pathname,'/ecfc_media_inventory_qa')
  assert.equal(parsed.username,'fixture')
  const db=new PrismaClient({datasources:{db:{url}}})
  try {
    assert.equal(await db.mediaObjectInventory.count(),0)
    const first=observations()
    assert.equal(await recordContentImageInventory(db,owner,family,first),4)
    const original=await db.mediaObjectInventory.findMany({orderBy:{id:'asc'}})
    assert.equal(original.length,4)
    assert.deepEqual(await Promise.all(Array.from({length:8},()=>recordContentImageInventory(db,owner,family,first))),Array(8).fill(4))
    assert.deepEqual(await db.mediaObjectInventory.findMany({orderBy:{id:'asc'}}),original)
    await assert.rejects(recordContentImageInventory(db,owner,family,[{...first[0],bytes:101},...first.slice(1)]),/CONTENT_MEDIA_OBSERVATION_CONFLICT/)
    await assert.rejects(recordContentImageInventory(db,owner,family,observations('other-1234567890')),/CONTENT_MEDIA_OBSERVATION_CONFLICT/)
    await assert.rejects(recordContentImageInventory(db,owner,family,first.slice(1)),/INVALID_CONTENT_MEDIA_OBSERVATIONS/)
    assert.deepEqual(await db.mediaObjectInventory.findMany({orderBy:{id:'asc'}}),original)
    // Hold the existing unique family rows with a separate transaction.
    // The observer must fail-open within its bounded budget, without modifying
    // or claiming complete coverage. Release and retry should still succeed.
    const observe=createContentImageInventoryObserver()
    let locked!:()=>void,unlock!:()=>void
    const acquired=new Promise<void>(r=>{locked=r}),release=new Promise<void>(r=>{unlock=r})
    const holder=db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM MediaObjectInventory WHERE familyId=${family} FOR UPDATE`
      locked()
      await release
    },{timeout:10000})
    await acquired
    // Explicitly observe the underlying transaction's settlement. The
    // caller deadline deliberately precedes DB/driver cleanup, and releasing
    // the external lock does not by itself prove that cleanup has completed.
    let settled!:()=>void
    const transactionSettled=new Promise<void>(r=>{settled=r})
    const trackedDb={
      $transaction:async (op:(tx:Prisma.TransactionClient)=>Promise<unknown>,options:{maxWait?:number;timeout?:number})=>{
        try{return await db.$transaction(op,options)}
        finally{settled()}
      }
    } as unknown as Parameters<typeof observe>[0]
    const start=Date.now()
    try{
      await assert.rejects(recordContentImageInventory(db,owner,family,first),/3572|NOWAIT|could not be acquired/i)
      assert.equal(await observe(trackedDb,owner,family,first),'unavailable')
      assert.ok(Date.now()-start<3000,'observer exceeded its bounded budget')
    }finally{unlock();await holder}
    await transactionSettled
    // Real, same-family retry after the underlying aborted operation settles.
    // Direct helper assertion exposes any hidden error rather than allowing
    // a best-effort observer to mask a broken DB recovery path.
    assert.equal(await recordContentImageInventory(db,owner,family,first),4)
    assert.equal(await observe(db,owner,family,first),'recorded')
    assert.deepEqual(await Promise.all(Array.from({length:8},()=>recordContentImageInventory(db,owner,family,first))),Array(8).fill(4))
    assert.deepEqual(await db.mediaObjectInventory.findMany({orderBy:{id:'asc'}}),original)
    console.info('REAL_MEDIA_INVENTORY_BUSY_BOUNDED_NO_MUTATION=PASS')
    console.info('REAL_MEDIA_INVENTORY_ATOMIC_IMMUTABLE_FAMILY=PASS')
  } finally {await db.$disconnect()}
})