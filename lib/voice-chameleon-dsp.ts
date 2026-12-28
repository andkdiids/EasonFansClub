import {CHAMELEON_RATE,planChameleonLength,parseChameleonParams,type ChameleonParams} from './voice-chameleon-policy'
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x))
function interpolate(x:Float32Array,position:number){const p=clamp(position,0,x.length-1),i=Math.floor(p),r=p-i;return x[i]*(1-r)+x[Math.min(i+1,x.length-1)]*r}
/** Input/output endpoints are mapped over the entire source. A bounded
 * sinusoidal phase warp creates wow/flutter without adding or dropping content. */
function resample(x:Float32Array,n:number,depth=0,cycles=1){const y=new Float32Array(n),dx=(x.length-1)/Math.max(1,n-1)
 for(let i=0;i<n;i++){const t=i/Math.max(1,n-1),warp=depth?(Math.sin(2*Math.PI*cycles*t)/(2*Math.PI*cycles))*depth:0;y[i]=interpolate(x,(i+warp*(n-1))*dx)}
 return y}
/** Waveform-similarity overlap-add. The pitch-shifted input is stretched to
 * the required output length. Correlation search is bounded and downsampled;
 * the final grain is pinned to the last source frame. */
function stretch(x:Float32Array,n:number,rate:number){
 if(x.length===n)return x
 const grain=Math.round(rate*.04),overlap=Math.round(rate*.012),hop=grain-overlap,search=Math.round(rate*.008)
 if(x.length<grain*2||n<grain*2)return resample(x,n)
 const y=new Float32Array(n),last=Math.max(0,x.length-grain)
 let first=true
 for(let out=0;out<n;out+=hop){
  const chunk=Math.min(grain,n-out),expected=Math.round(out/Math.max(1,n-grain)*last)
  let pos=clamp(expected,0,last)
  if(!first&&out+grain<n){
   let best=-Infinity
   const lo=Math.max(0,pos-search),hi=Math.min(last,pos+search)
   for(let candidate=lo;candidate<=hi;candidate+=4){let cross=0,powerA=1e-9,powerB=1e-9
    for(let i=0;i<overlap;i+=4){const a=y[out+i],b=x[candidate+i];cross+=a*b;powerA+=a*a;powerB+=b*b}
    const score=cross/Math.sqrt(powerA*powerB)-Math.abs(candidate-expected)/(search+1)*.035
    if(score>best){best=score;pos=candidate}
   }
  }else if(out+grain>=n)pos=Math.max(0,x.length-chunk)
  for(let i=0;i<chunk;i++){const value=x[pos+i]??0
   if(!first&&i<overlap){const t=(i+1)/(overlap+1),weight=.5-.5*Math.cos(Math.PI*t);y[out+i]=y[out+i]*(1-weight)+value*weight}
   else y[out+i]=value
  }
  first=false
  if(out+grain>=n)break
 }
 return y
}
function lowpass(x:Float32Array,cut:number,rate:number){const alpha=1-Math.exp(-2*Math.PI*cut/rate);let a=0;for(let i=0;i<x.length;i++){a+=alpha*(x[i]-a);x[i]=a}}
function highpass(x:Float32Array,cut:number,rate:number){const alpha=1-Math.exp(-2*Math.PI*cut/rate);let a=0;for(let i=0;i<x.length;i++){const value=x[i];a+=alpha*(value-a);x[i]=value-a}}
/** Resonance shaping is independent of pitch/speed. Broad, bounded vocal
 * bands shift in frequency with the formant parameter; this is not cloning. */
function resonance(x:Float32Array,center:number,db:number,rate:number){
 const A=Math.pow(10,db/40),w=2*Math.PI*center/rate,alpha=Math.sin(w)/(2*.85),cos=Math.cos(w)
 const a0=1+alpha/A,b0=(1+alpha*A)/a0,b1=-2*cos/a0,b2=(1-alpha*A)/a0,a1=-2*cos/a0,a2=(1-alpha/A)/a0
 let x1=0,x2=0,y1=0,y2=0
 for(let i=0;i<x.length;i++){const v=x[i],z=b0*v+b1*x1+b2*x2-a1*y1-a2*y2;x2=x1;x1=v;y2=y1;y1=z;x[i]=z}
}
/** Pure bounded worker DSP. Always derives from immutable original PCM. */
export function processChameleonPcm(source:Float32Array,params:ChameleonParams,maxSeconds:number,rate=CHAMELEON_RATE){
 const p=parseChameleonParams(params),plan=planChameleonLength(source.length,maxSeconds,p,rate)
 if(source.some(v=>!Number.isFinite(v)))throw Error('CHAMELEON_PCM_INVALID')
 const pitch=2**(p.pitch/12),pitchLength=Math.max(1,Math.round(source.length/pitch))
 const pitched=resample(source,pitchLength,p.dynamicSpeed?p.dynamicDepth:0,Math.max(1,Math.round(source.length/rate*1.3)))
 const out=stretch(pitched,plan.samples,rate)
 if(p.highHz>0)highpass(out,p.highHz,rate)
 lowpass(out,p.lowHz,rate)
 if(p.formant!==0){const shift=2**p.formant;for(const hz of [650,1500,2450]){resonance(out,hz,-Math.abs(p.formant)*7,rate);resonance(out,hz*shift,Math.abs(p.formant)*10,rate)}}
 let seed=0x5f3759df
 if(p.ringMix||p.saturation||p.noise)for(let i=0;i<out.length;i++){
  let v=out[i]
  if(p.ringMix)v*=1-p.ringMix+p.ringMix*Math.sin(2*Math.PI*p.ringHz*i/rate+.2*Math.sin(2*Math.PI*2.1*i/rate))
  if(p.saturation){const gain=1+p.saturation*3;v=v*(1-p.saturation)+Math.tanh(gain*v)/Math.tanh(gain)*p.saturation}
  if(p.noise){seed=(Math.imul(seed,1664525)+1013904223)>>>0;v+=(seed/4294967295*2-1)*p.noise}
  out[i]=v
 }
 if(p.delayMs&&p.delayMix||p.reverbMix){
  const dry=out.slice(),taps:[number,number][]=[]
  if(p.delayMs&&p.delayMix)taps.push([Math.round(rate*p.delayMs/1000),p.delayMix])
  if(p.reverbMix)for(const [ms,gain] of [[29,.45],[47,.32],[71,.23],[109,.16]] as const)taps.push([Math.round(rate*ms/1000),p.reverbMix*gain])
  // Do not append a tail or discard the end of speech. Fade only the effect
  // during the last few milliseconds; preserve the dry signal throughout.
  for(let i=0;i<out.length;i++){let wet=0;for(const [delay,gain] of taps)if(i>=delay)wet+=dry[i-delay]*gain;out[i]=dry[i]+wet*Math.min(1,(out.length-i)/(rate*.008))}
 }
 // Preserve the relative input loudness; avoid making weak recordings or processed voices inaudible.
 let peak=0,sourceEnergy=0,outputEnergy=0;for(const v of source)sourceEnergy+=v*v;for(const v of out){peak=Math.max(peak,Math.abs(v));outputEnergy+=v*v}
 const inRms=Math.sqrt(sourceEnergy/source.length),outRms=Math.sqrt(outputEnergy/out.length)
 const match=outRms&&inRms?clamp(inRms/outRms,.75,1.5):1
 const gain=Math.min(match,peak>0?.94/peak:1.5)
 for(let i=0;i<out.length;i++)out[i]=clamp(out[i]*gain,-.94,.94)
 return {pcm:out,durationMs:plan.durationMs,effectiveSpeed:plan.effectiveSpeed,waveform:chameleonWaveform(out,40)}
}
export function chameleonWaveform(pcm:Float32Array,bins=40){return Array.from({length:bins},(_,i)=>{let peak=0;for(let j=Math.floor(i*pcm.length/bins);j<Math.floor((i+1)*pcm.length/bins);j++)peak=Math.max(peak,Math.abs(pcm[j]));return peak})}
export function chameleonWav(pcm:Float32Array,rate=CHAMELEON_RATE){
 const bytes=new ArrayBuffer(44+pcm.length*2),v=new DataView(bytes)
 const ascii=(off:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(off+i,s.charCodeAt(i))}
 ascii(0,'RIFF');v.setUint32(4,bytes.byteLength-8,true);ascii(8,'WAVE');ascii(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);ascii(36,'data');v.setUint32(40,pcm.length*2,true)
 for(let i=0;i<pcm.length;i++)v.setInt16(44+i*2,Math.round(clamp(pcm[i],-1,1)*32767),true)
 return bytes
}