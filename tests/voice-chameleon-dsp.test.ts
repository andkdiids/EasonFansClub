import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {CHAMELEON_RATE,CHAMELEON_RAW_WAV_LIMIT,DEFAULT_CHAMELEON_POLICY,parseChameleonPolicy,chameleonEffectUnlocked,chameleonCanSelect,planChameleonLength} from '../lib/voice-chameleon-policy'
import {chameleonWav,processChameleonPcm} from '../lib/voice-chameleon-dsp'
import {tryDecodeChameleonWave} from '../lib/voice-chameleon-client'
const rate=CHAMELEON_RATE
const policy={...DEFAULT_CHAMELEON_POLICY,enabled:true}
const effect=(id:string)=>policy.effects.find(e=>e.id===id)!
/** Deterministic modulated tones for engineering checks, not human speech. */
function fixture(seconds:number){return Float32Array.from({length:seconds*rate},(_,i)=>{
 const t=i/rate,envelope=.16+.18*Math.abs(Math.sin(Math.PI*3.1*t)),voice=Math.sin(2*Math.PI*193*t)+.32*Math.sin(2*Math.PI*386*t)+.13*Math.sin(2*Math.PI*772*t)
 return envelope*voice*(.8+.2*Math.sin(2*Math.PI*.71*t))
 })}
test('fixed default catalog, permanent effects, current send permission and config fail closed',()=>{
 assert.deepEqual(parseChameleonPolicy(policy).effects.map(e=>e.name),['原聲','超人','大個女','小孩不懂怕','阿怪','改造人','太空漫遊','時光倒流'])
 for(const [seconds,count] of [[15,3],[30,5],[45,7],[60,8]])assert.equal(policy.effects.filter(e=>chameleonEffectUnlocked(e,seconds,false)).length,count)
 assert.equal(policy.effects.filter(e=>chameleonEffectUnlocked(e,0,true)).length,8)
 assert.equal(chameleonCanSelect(policy,'time-rewind',1,{seconds:15,historicalMaxSeconds:60,adminExempt:false}),true)
 assert.equal(chameleonCanSelect(policy,'time-rewind',1,{seconds:60,historicalMaxSeconds:15,adminExempt:false}),false)
 assert.equal(chameleonCanSelect(policy,'time-rewind',1,{seconds:0,historicalMaxSeconds:60,adminExempt:true}),false)
 assert.equal(chameleonCanSelect(policy,'time-rewind',2,{seconds:60,historicalMaxSeconds:60,adminExempt:true}),false)
 assert.equal(chameleonCanSelect({...policy,enabled:false},'alien',1,{seconds:30,historicalMaxSeconds:30,adminExempt:false}),false)
 assert.equal(effect('alien').params.speed,1.70);assert.equal(effect('little-child').params.speed,1.30)
 assert.equal(effect('alien').version,2);assert.equal(effect('little-child').version,2)
 assert.equal(chameleonCanSelect(policy,'alien',1,{seconds:30,historicalMaxSeconds:30,adminExempt:false}),false)
 assert.equal(chameleonCanSelect(policy,'alien',2,{seconds:30,historicalMaxSeconds:30,adminExempt:false}),true)
 const bad=structuredClone(policy);bad.effects[4].params.speed=1.81
 assert.throws(()=>parseChameleonPolicy(bad),/INVALID/)
})
test('speed is rendered into the actual WAV, cap original and output independently, slow never truncates',()=>{
 assert.equal(planChameleonLength(14*rate,15,effect('alien').params).samples,Math.round(14*rate/1.7))
 assert.equal(planChameleonLength(13*rate,15,effect('little-child').params).samples,10*rate)
 const slow=planChameleonLength(15*rate,15,effect('superman').params)
 assert.equal(slow.samples,15*rate);assert.equal(slow.effectiveSpeed,1)
 assert.throws(()=>planChameleonLength(16*rate,15,effect('alien').params),/SOURCE_DURATION/)
 const short=planChameleonLength(rate,15,effect('alien').params)
 assert.equal(short.samples,rate)
 assert.equal(chameleonWav(new Float32Array(60*rate)).byteLength,CHAMELEON_RAW_WAV_LIMIT)
})
test('all seven processed files are distinct, bounded, full source unchanged and reproducible',()=>{
 const original=fixture(5),before=createHash('sha256').update(Buffer.from(original.buffer)).digest('hex'),resultHashes=new Set<string>()
 for(const e of policy.effects.filter(e=>e.id!=='original')){
  const result=processChameleonPcm(original,e.params,15),wav=chameleonWav(result.pcm),view=new DataView(wav),hash=createHash('sha256').update(Buffer.from(wav)).digest('hex')
  assert.equal(view.getUint32(40,true)/2,result.pcm.length)
  assert.equal(result.pcm.length,planChameleonLength(original.length,15,e.params).samples)
  assert.ok(result.pcm.every(x=>Number.isFinite(x)&&Math.abs(x)<=.941))
  assert.equal(result.waveform.length,40);assert.ok(result.waveform.some(x=>x>.01));assert.ok(result.waveform[39]>.01)
  assert.equal(hash,createHash('sha256').update(Buffer.from(chameleonWav(processChameleonPcm(original,e.params,15).pcm))).digest('hex'))
  resultHashes.add(hash)
 }
 assert.equal(resultHashes.size,7)
 assert.equal(createHash('sha256').update(Buffer.from(original.buffer)).digest('hex'),before)
})
test('15 and 60 second processing metrics on this test machine',()=>{
 for(const seconds of [15,60]){
  const pcm=fixture(seconds),begin=performance.now(),result=processChameleonPcm(pcm,effect('alien').params,seconds===15?15:60)
  console.info('CHAMELEON_DSP_MEASURED '+JSON.stringify({sourceSeconds:seconds,outputMs:result.durationMs,processingMs:Math.round(performance.now()-begin)}))
  assert.ok(result.durationMs<=seconds*1000&&result.durationMs>=1000)
 }
})
test('bounded real WAV decode fallback does not require Web Audio and rejects malformed/overlong sources',()=>{
 const input=fixture(2),decoded=tryDecodeChameleonWave(chameleonWav(input),15)
 assert.ok(decoded);assert.equal(decoded.length,input.length)
 assert.equal(tryDecodeChameleonWave(new ArrayBuffer(100),15),null)
 assert.throws(()=>tryDecodeChameleonWave(chameleonWav(fixture(16)),15),/SOURCE_DURATION_INVALID/)
})
