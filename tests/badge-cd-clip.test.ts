import test from 'node:test'
import assert from 'node:assert/strict'
import { clipWithinApprovedInterval,createApprovedCdClip } from '../lib/badge-cd-clip'
function testTone(){
  const rate=44100, n=rate*2, b=Buffer.alloc(44+n*2)
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20)
  b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
  b.write('data',36);b.writeUInt32LE(n*2,40)
  // First second silent and second second audible: prove the actual nonzero start is used.
  for(let i=rate;i<n;i++)b.writeInt16LE(Math.round(12000*Math.sin(2*Math.PI*440*i/rate)),44+i*2)
  return b
}
test('server range requires verified rights and caps duration',()=>{
 const now=Date.now(), grant={approved:true,startMs:1000,endMs:2000,expiresAtMs:now+10000}
 assert.equal(clipWithinApprovedInterval({startMs:1000,durationMs:500},grant,now),true)
 for(const range of [{startMs:999,durationMs:500},{startMs:1500,durationMs:501},{startMs:1000,durationMs:60001}])
  assert.equal(clipWithinApprovedInterval(range,grant,now),false)
 assert.equal(clipWithinApprovedInterval({startMs:1000,durationMs:500},{...grant,approved:false},now),false)
 assert.equal(clipWithinApprovedInterval({startMs:1000,durationMs:500},grant,grant.expiresAtMs),false)
})
test('real ffmpeg returns only the selected half second, not the original source',async()=>{
 const grant={approved:true,startMs:1000,endMs:2000,expiresAtMs:Date.now()+60000}
 const clip=await createApprovedCdClip(testTone(),{startMs:1000,durationMs:500},grant)
 assert.equal(clip.durationMs,500)
 assert.equal(clip.bytes.length,44+44100*4/2)
 assert.equal(clip.bytes.readUInt32LE(40),44100*4/2)
 let peak=0
 for(let i=44;i<clip.bytes.length;i+=2)peak=Math.max(peak,Math.abs(clip.bytes.readInt16LE(i)))
 assert.ok(peak>5000,'selected second is audible, unlike the first second')
 await assert.rejects(createApprovedCdClip(testTone(),{startMs:0,durationMs:500},grant))
})
