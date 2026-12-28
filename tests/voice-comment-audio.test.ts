import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeVoiceCommentAudio,voiceWaveform,VoiceAudioError,voiceAudioTools } from '../lib/voice-comment-audio'
/** Procedural neutral test tone only, not music or a user's recording. */
function wav(seconds:number,rate=16000,silent=false){
 const n=Math.round(seconds*rate),data=Buffer.alloc(n*2),header=Buffer.alloc(44)
 for(let i=0;i<n;i++)data.writeInt16LE(silent?0:Math.round(8000*Math.sin(i*2*Math.PI*440/rate)),i*2)
 header.write('RIFF');header.writeUInt32LE(36+data.length,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(data.length,40)
 return Buffer.concat([header,data])
}
const expected=(code:string)=>(error:unknown)=>error instanceof VoiceAudioError&&error.code===code
test('real audio decode, mono AAC output, exact playable duration and waveform from audio',{timeout:45_000},async()=>{
 const tools=await voiceAudioTools()
 const audio=await normalizeVoiceCommentAudio({bytes:wav(1.4),declaredMime:'audio/wav',maxSeconds:15,maxBytes:2*1024*1024},tools)
 assert.equal(audio.codec,'aac');assert.equal(audio.contentType,'audio/mp4');assert.ok(audio.durationMs>=1390&&audio.durationMs<=1450);assert.equal(audio.waveform.length,80);assert.ok(audio.waveform.some(x=>x>0));assert.equal(audio.hasAudibleSignal,true);assert.match(audio.sha256,/^[a-f0-9]{64}$/)
 const silence=await normalizeVoiceCommentAudio({bytes:wav(1.25,16000,true),declaredMime:'audio/wav',maxSeconds:15,maxBytes:2*1024*1024},tools)
 assert.equal(silence.hasAudibleSignal,false);assert.ok(silence.waveform.every(x=>x===0))
})
test('rejects wrong MIME/container, insufficient duration and over-stage or over-60 actual source without trimming',{timeout:45_000},async()=>{
 const tools=await voiceAudioTools(),maxBytes=2*1024*1024
 await assert.rejects(normalizeVoiceCommentAudio({bytes:wav(1.2),declaredMime:'image/png',maxSeconds:15,maxBytes},tools),expected('VOICE_AUDIO_MIME_UNSUPPORTED'))
 await assert.rejects(normalizeVoiceCommentAudio({bytes:wav(1.2),declaredMime:'audio/mp4',maxSeconds:15,maxBytes},tools),expected('VOICE_AUDIO_FORMAT_INVALID'))
 await assert.rejects(normalizeVoiceCommentAudio({bytes:wav(.75),declaredMime:'audio/wav',maxSeconds:15,maxBytes},tools),expected('VOICE_AUDIO_TOO_SHORT'))
 await assert.rejects(normalizeVoiceCommentAudio({bytes:wav(15.2),declaredMime:'audio/wav',maxSeconds:15,maxBytes},tools),expected('VOICE_AUDIO_DURATION_LIMIT'))
 await assert.rejects(normalizeVoiceCommentAudio({bytes:wav(60.2),declaredMime:'audio/wav',maxSeconds:60,maxBytes},tools),expected('VOICE_AUDIO_DURATION_LIMIT'))
 const exact=await normalizeVoiceCommentAudio({bytes:wav(15),declaredMime:'audio/wav',maxSeconds:15,maxBytes},tools);assert.equal(exact.durationMs,15000)
})
test('waveform preserves actual silence and peak positions',()=>{
 const pcm=Buffer.alloc(1600);for(let i=160;i<320;i++)pcm.writeInt16LE(10000,i*2)
 const result=voiceWaveform(pcm,20);assert.equal(result.waveform[0],0);assert.equal(result.waveform[5],255);assert.equal(result.waveform[12],0)
})
