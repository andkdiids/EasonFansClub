import {CHAMELEON_RATE} from './voice-chameleon-policy'
type WindowAudio=typeof window&{webkitAudioContext?:typeof AudioContext;webkitOfflineAudioContext?:typeof OfflineAudioContext}
/** Bounded signed-16 PCM WAV fallback for browser builds without Web Audio
 * decode. No unsupported container is guessed; original voice remains usable. */
export function tryDecodeChameleonWave(bytes:ArrayBuffer,maxSeconds:number):Float32Array|null{
 if(bytes.byteLength<44||bytes.byteLength>12*1024*1024)return null
 const v=new DataView(bytes),four=(i:number)=>String.fromCharCode(v.getUint8(i),v.getUint8(i+1),v.getUint8(i+2),v.getUint8(i+3))
 if(four(0)!=='RIFF'||four(8)!=='WAVE'||v.getUint32(4,true)+8!==bytes.byteLength)return null
 let rate=0,channels=0,dataOffset=-1,dataBytes=0,format=0,bits=0
 for(let p=12;p+8<=bytes.byteLength;){const type=four(p),size=v.getUint32(p+4,true),next=p+8+size+(size&1)
  if(next>bytes.byteLength||next<=p)return null
  if(type==='fmt '){if(size<16)return null;format=v.getUint16(p+8,true);channels=v.getUint16(p+10,true);rate=v.getUint32(p+12,true);bits=v.getUint16(p+22,true)}
  if(type==='data'){if(dataOffset!==-1)return null;dataOffset=p+8;dataBytes=size}
  p=next
 }
 if(format!==1||bits!==16||![1,2].includes(channels)||rate<8000||rate>48000||dataOffset<0||!dataBytes||dataBytes%(channels*2))return null
 const frames=dataBytes/(channels*2)
 if(frames<rate||frames>maxSeconds*rate)throw Error('CHAMELEON_SOURCE_DURATION_INVALID')
 const pcm=new Float32Array(frames)
 // Average channels, with a bounded anti-alias low pass for downsampling.
 let filtered=0;const alpha=rate>CHAMELEON_RATE?1-Math.exp(-2*Math.PI*10500/rate):1
 for(let i=0;i<frames;i++){let value=0;for(let c=0;c<channels;c++)value+=v.getInt16(dataOffset+(i*channels+c)*2,true)/(32768*channels);filtered+=alpha*(value-filtered);pcm[i]=filtered}
 if(rate===CHAMELEON_RATE)return pcm
 const length=Math.round(frames*CHAMELEON_RATE/rate),out=new Float32Array(length)
 for(let i=0;i<length;i++){const p=i*rate/CHAMELEON_RATE,j=Math.min(frames-1,Math.floor(p));out[i]=pcm[j]+(pcm[Math.min(frames-1,j+1)]-pcm[j])*(p-j)}
 if(out.length<CHAMELEON_RATE||out.length>maxSeconds*CHAMELEON_RATE)throw Error('CHAMELEON_SOURCE_DURATION_INVALID')
 return out
}
/** Local decode only; no source bytes are sent to an external service. */
export async function decodeChameleonPcm(blob:Blob,maxSeconds:number):Promise<Float32Array>{
 const w=window as WindowAudio,AC=w.AudioContext||w.webkitAudioContext,bytes=await blob.arrayBuffer()
 if(!AC){const fallback=tryDecodeChameleonWave(bytes,maxSeconds);if(fallback)return fallback;throw Error('CHAMELEON_UNSUPPORTED')}
 let context:AudioContext
 try{context=new AC({sampleRate:CHAMELEON_RATE})}catch{context=new AC()}
 try{
  let decoded:AudioBuffer
  try{decoded=await context.decodeAudioData(bytes.slice(0))}catch(error){const fallback=tryDecodeChameleonWave(bytes,maxSeconds);if(fallback)return fallback;throw error}
  if(!Number.isFinite(decoded.duration)||decoded.duration<1||decoded.duration>maxSeconds)throw Error('CHAMELEON_SOURCE_DURATION_INVALID')
  if(decoded.sampleRate!==CHAMELEON_RATE){
   const Offline=w.OfflineAudioContext||w.webkitOfflineAudioContext
   if(!Offline){const fallback=tryDecodeChameleonWave(bytes,maxSeconds);if(fallback)return fallback;throw Error('CHAMELEON_UNSUPPORTED')}
   const offline=new Offline(1,Math.round(decoded.duration*CHAMELEON_RATE),CHAMELEON_RATE),source=offline.createBufferSource()
   source.buffer=decoded;source.connect(offline.destination);source.start();decoded=await offline.startRendering()
  }
  const mono=new Float32Array(decoded.length)
  for(let i=0;i<decoded.numberOfChannels;i++){const p=decoded.getChannelData(i);for(let j=0;j<mono.length;j++)mono[j]+=p[j]/decoded.numberOfChannels}
  if(mono.length<CHAMELEON_RATE||mono.length>maxSeconds*CHAMELEON_RATE)throw Error('CHAMELEON_SOURCE_DURATION_INVALID')
  return mono
 }finally{await context.close().catch(()=>{})}
}