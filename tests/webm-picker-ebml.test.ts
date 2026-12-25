import assert from 'node:assert/strict'
import test from 'node:test'
import { detectSelectedMedia } from '../lib/live-photo-browser'

const head = Buffer.from('1a45dfa3','hex')
const docType = Buffer.from('4282847765626d','hex')
function size(length:number,width:number){
  const bytes=new Uint8Array(width)
  for(let i=width-1;i>=0;i--){bytes[i]=length&255;length=Math.floor(length/256)}
  bytes[0]|=1<<(8-width)
  return bytes
}
async function classify(bytes:Uint8Array,mime='video/webm'){
  return (await detectSelectedMedia([new File([Buffer.from(bytes)],'fixture.webm',{type:mime})],true)).items[0]
}

test('WebM accepts finite EBML header sizes encoded in every legal width including FFmpeg 8-byte size',async()=>{
  for(let width=1;width<=8;width++){
    const item=await classify(Buffer.concat([head,size(docType.length,width),docType]))
    assert.equal(item.kind,'video','width '+width)
    assert.equal(item.webm,true)
  }
  // Exact prefix emitted by FFmpeg's valid generated VP8 WebM.
  const ffmpegHeader=Buffer.from('1a45dfa3010000000000001f4286810142f7810142f2810442f381084282847765626d4287810242858102','hex')
  const item=await classify(ffmpegHeader,'application/octet-stream')
  assert.equal(item.kind,'video')
  assert.equal(item.webm,true)
})

test('invalid EBML and spoofed MIME remain unsupported, never a Live Photo',async()=>{
  for(const bytes of [
    Buffer.concat([head,Buffer.from('01ffffffffffffff','hex'),docType]),
    Buffer.concat([head,Buffer.from('0120000000000000','hex'),docType]),
    Buffer.concat([head,size(docType.length+1,8),docType]),
    Buffer.concat([head,size(docType.length,8),Buffer.from('4282846d6b7621','hex')]),
    Buffer.concat([head,size(7,8),Buffer.from('4282ff7765626d','hex')]),
    Buffer.from('0000000000000000','hex'),
  ]){
    const item=await classify(bytes)
    assert.equal(item.kind,'unsupported')
    assert.equal(item.webm,undefined)
  }
})