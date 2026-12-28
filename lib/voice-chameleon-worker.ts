import {chameleonWav,processChameleonPcm} from './voice-chameleon-dsp'
import {CHAMELEON_RATE,type ChameleonParams} from './voice-chameleon-policy'
type Request={id:number;pcm:ArrayBuffer;params:ChameleonParams;maxSeconds:number}
const scope=self as unknown as {onmessage:((event:MessageEvent<Request>)=>void)|null;postMessage:(value:unknown,transfer?:Transferable[])=>void}
scope.onmessage=event=>{
 const {id,pcm,params,maxSeconds}=event.data
 try{
  const begin=performance.now(),result=processChameleonPcm(new Float32Array(pcm),params,maxSeconds,CHAMELEON_RATE),wav=chameleonWav(result.pcm)
  scope.postMessage({id,ok:true,wav,durationMs:result.durationMs,effectiveSpeed:result.effectiveSpeed,waveform:result.waveform,processingMs:Math.round(performance.now()-begin)},[wav])
 }catch{scope.postMessage({id,ok:false})}
}