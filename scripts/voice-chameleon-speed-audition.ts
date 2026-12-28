import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {CHAMELEON_RATE,DEFAULT_CHAMELEON_POLICY} from '../lib/voice-chameleon-policy'
import {chameleonWav,processChameleonPcm} from '../lib/voice-chameleon-dsp'
const require=createRequire(import.meta.url)
const ffmpeg:string=require('@ffmpeg-installer/ffmpeg').path
const target=path.resolve('artifacts/evidence/voice-chameleon-speed-v2')
const sourceRoot=path.resolve('artifacts/evidence/voice-chameleon-v1')
const rate=CHAMELEON_RATE,sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
const sources=[
 {language:'mandarin',author:'Ngguls; spoken version of Chinese Wikipedia article 塔兹语',page:'https://commons.wikimedia.org/wiki/File:Zh-塔兹语.ogg',license:'CC BY-SA 3.0',licenseUrl:'https://creativecommons.org/licenses/by-sa/3.0/',source:'mandarin-source.ogg'},
 {language:'cantonese',author:'Commusic; spoken version of Chinese Wikipedia article 盲文',page:'https://commons.wikimedia.org/wiki/File:Zh-yue-盲文.ogg',license:'CC BY-SA 4.0',licenseUrl:'https://creativecommons.org/licenses/by-sa/4.0/',source:'cantonese-source.ogg'}
]
const effects=[{id:'little-child',prior:1.12},{id:'alien',prior:1.4}]
const results=[]
for(const info of sources){
 const file=path.join(sourceRoot,info.source),raw=execFileSync(ffmpeg,['-nostdin','-v','error','-ss','2','-i',file,'-t','12','-ac','1','-ar',String(rate),'-f','s16le','pipe:1'],{maxBuffer:2*1024*1024,timeout:30000})
 const pcm=Float32Array.from({length:raw.length/2},(_,i)=>raw.readInt16LE(i*2)/32768),before=sha(Buffer.from(pcm.buffer))
 const dest=path.join(target,info.language);mkdirSync(dest,{recursive:true})
 const short=pcm.slice(0,4*rate),bands:Float32Array[]=[short,new Float32Array(rate/3)]
 writeFileSync(path.join(dest,'original.wav'),Buffer.from(chameleonWav(pcm)))
 for(const item of effects){
  const configured=DEFAULT_CHAMELEON_POLICY.effects.find(e=>e.id===item.id)!
  for(const version of ['previous','revised'] as const){
   const params=version==='previous'?{...configured.params,speed:item.prior}:configured.params
   const t=performance.now(),out=processChameleonPcm(pcm,params,15),bytes=Buffer.from(chameleonWav(out.pcm))
   const filename=item.id+'-'+version+'.wav';writeFileSync(path.join(dest,filename),bytes)
   let peak=0,sum=0;for(const v of out.pcm){peak=Math.max(peak,Math.abs(v));sum+=v*v}
   if(peak>.941||out.durationMs<1000||out.durationMs>15000||before!==sha(Buffer.from(pcm.buffer)))throw Error('SPEED_AUDITION_INVALID')
   results.push({language:info.language,id:item.id,version,speed:params.speed,durationMs:out.durationMs,peak,rms:Math.sqrt(sum/out.pcm.length),processingMs:Math.round(performance.now()-t),sha256:sha(bytes)})
   bands.push(processChameleonPcm(short,params,15).pcm,new Float32Array(rate/3))
  }
 }
 const montage=new Float32Array(bands.reduce((n,x)=>n+x.length,0));let offset=0;for(const part of bands){montage.set(part,offset);offset+=part.length}
 const wavPath=path.join(dest,'speed-comparison.wav');writeFileSync(wavPath,Buffer.from(chameleonWav(montage)))
 execFileSync(ffmpeg,['-nostdin','-v','error','-y','-i',wavPath,'-codec:a','libmp3lame','-b:a','64k',path.join(target,info.language+'-speed-comparison.mp3')],{stdio:'inherit',timeout:30000})
 writeFileSync(path.join(dest,'LICENSE.txt'),[info.author,info.page,info.license,info.licenseUrl,'Changes: 2–14s converted to mono PCM; old and new speed DSP renderings. Comparison uses first 4s of each unprocessed source to compare the same words; order original, child previous/revised, alien previous/revised. Derivatives are shared under the same source license. No endorsement is implied.','Source SHA-256: '+sha(readFileSync(file))].join('\n')+'\n')
}
writeFileSync(path.join(target,'measurements.json'),JSON.stringify({sources,results},null,2))
console.info(JSON.stringify(results))
