import test from 'node:test'
import assert from 'node:assert/strict'
import { renderMechanicalCue, mechanicalDuration, createCdMechanicalPlayer } from '../lib/angel-gift-cd-mechanical-cue'
test('short original cue, transient, quiet motor and clean tail', () => {
  const peak=(a:Float32Array)=>a.reduce((v,x)=>Math.max(v,Math.abs(x)),0)
  const rms=(a:Float32Array)=>Math.sqrt(a.reduce((v,x)=>v+x*x,0)/a.length)
  for(const rate of [22050,44100,48000]) {
    const output=renderMechanicalCue(rate)
    assert.equal(output.length,Math.ceil(mechanicalDuration*rate))
    assert.deepEqual(output,renderMechanicalCue(rate))
    const band=(start:number,end:number)=>output.slice(rate*start,rate*end)
    assert.equal(peak(band(0,.008)),0)
    assert.ok(peak(band(.01,.06))>.14)
    assert.ok(rms(band(.6,1.3))>.006 && peak(band(.6,1.3))<.04)
    assert.ok(rms(band(1.9,2.025))<.001)
    assert.ok(peak(output)<.5 && Math.abs(output.at(-1)!)<1e-10)
  }
})
test('mute, suspension, serial replacement and keyed fade', () => {
  const calls: string[]=[]
  const context = {
    state:'suspended',sampleRate:8000,currentTime:10,
    createBuffer: (_:number,length:number)=>({getChannelData:()=>new Float32Array(length)}),
    createGain:()=>({gain:{value:1,cancelAndHoldAtTime:(t:number)=>calls.push('hold:'+t),linearRampToValueAtTime:(v:number,t:number)=>calls.push('fade:'+v+':'+t)},connect:()=>{},disconnect:()=>{}}),
    createBufferSource:()=>({connect(node:object){return node},start:()=>calls.push('start'),stop:(t:number)=>calls.push('stop:'+t),disconnect:()=>{}}),
  }
  const f=createCdMechanicalPlayer(()=>({context:context as unknown as AudioContext,bus:{} as AudioNode}))
  assert.equal(f.playAccepted(1,false),false)
  assert.equal(f.playAccepted(2,true),false)
  context.state='running'
  assert.equal(f.playAccepted(2,true),false,'do not replay after suspended context resumes')
  assert.equal(f.playAccepted(3,true),true)
  f.silence(2)
  assert.deepEqual(calls,['start'])
  assert.equal(f.playAccepted(4,true),true)
  assert.deepEqual(calls,['start','hold:10','fade:0:10.042','stop:10.042','start'])
  f.silence(3); f.silence(4)
  assert.equal(calls.length,8)
  f.reset()
  assert.equal(f.playAccepted(3,true),false)
})
