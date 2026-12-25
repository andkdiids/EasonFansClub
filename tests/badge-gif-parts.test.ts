import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash,randomUUID } from 'node:crypto'
import { mkdtemp,readFile,realpath,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { BADGE_GIF_PART_BYTES,createBadgeGifPartStore } from '../lib/badge-gif-parts'
import sharp from 'sharp'
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
const partRequest=(part:Buffer)=>new Request('http://localhost',{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(part)})
test('real GIF split upload is resumable, idempotent, hash checked, and exact original reconstructed',async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'ecfc-part-test-')))
  try{
    const id=randomUUID()
    const gif=await sharp(Buffer.from([220,0,0,255,0,210,0,255]),{raw:{width:1,height:2,pageHeight:1,channels:4}}).gif({delay:[60,90],loop:1,keepDuplicateFrames:true}).toBuffer()
    assert.equal(gif.at(-1),0x3b)
    const comment=Buffer.concat([Buffer.from([0x21,0xfe]),...Array.from({length:17000},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,32)])),Buffer.from([0])])
    const original=Buffer.concat([gif.subarray(0,-1),comment,Buffer.from([0x3b])])
    const first=original.subarray(0,BADGE_GIF_PART_BYTES),second=original.subarray(BADGE_GIF_PART_BYTES)
    const store=createBadgeGifPartStore(root)!
    assert.deepEqual(await store.status(id,original.length),[])
    await store.put(id,original.length,1,sha(second),partRequest(second))
    await assert.rejects(store.assemble(id,original.length,join(root,'incomplete.gif'),new AbortController().signal),/PARTS_INCOMPLETE/)
    const resumed=createBadgeGifPartStore(root)!
    assert.deepEqual(await resumed.status(id,original.length),[{index:1,sha256:sha(second)}])
    await assert.rejects(resumed.put(id,original.length,0,'0'.repeat(64),partRequest(first)),/PART_INVALID/)
    await resumed.put(id,original.length,0,sha(first),partRequest(first))
    await resumed.put(id,original.length,0,sha(first),partRequest(first))
    const altered=Buffer.from(first);altered[100]^=1
    await assert.rejects(resumed.put(id,original.length,0,sha(altered),partRequest(altered)),/PART_CONFLICT/)
    const result=await resumed.assemble(id,original.length,join(root,'final.gif'),new AbortController().signal)
    assert.deepEqual(result,{bytes:original.length,sha256:sha(original)})
    assert.deepEqual(await readFile(join(root,'final.gif')),original)
    await resumed.clear(id,original.length)
    assert.deepEqual(await resumed.status(id,original.length),[])
    await assert.rejects(resumed.status('../invalid',original.length),/PART_INVALID/)
  }finally{await rm(root,{recursive:true,force:true})}
})
