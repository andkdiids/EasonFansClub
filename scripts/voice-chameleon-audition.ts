import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {CHAMELEON_RATE,DEFAULT_CHAMELEON_POLICY} from '../lib/voice-chameleon-policy'
import {chameleonWav,processChameleonPcm} from '../lib/voice-chameleon-dsp'
const require=createRequire(import.meta.url)
const ffmpeg:string=require('@ffmpeg-installer/ffmpeg').path
const target=path.resolve('artifacts/evidence/voice-chameleon-v1')
const sources=[
 {language:'mandarin',author:'Ngguls; spoken version of Chinese Wikipedia article 塔兹语',page:'https://commons.wikimedia.org/wiki/File:Zh-塔兹语.ogg',license:'CC BY-SA 3.0',licenseUrl:'https://creativecommons.org/licenses/by-sa/3.0/',source:'mandarin-source.ogg'},
 {language:'cantonese',author:'Commusic; spoken version of Chinese Wikipedia article 盲文',page:'https://commons.wikimedia.org/wiki/File:Zh-yue-盲文.ogg',license:'CC BY-SA 4.0',licenseUrl:'https://creativecommons.org/licenses/by-sa/4.0/',source:'cantonese-source.ogg'}
]
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex')
const results=[]
for(const info of sources){
 const src=path.join(target,info.source),raw=execFileSync(ffmpeg,['-nostdin','-v','error','-ss','2','-i',src,'-t','12','-ac','1','-ar',String(CHAMELEON_RATE),'-f','s16le','pipe:1'],{maxBuffer:2*1024*1024,timeout:30000})
 const pcm=new Float32Array(raw.length/2);for(let i=0;i<pcm.length;i++)pcm[i]=raw.readInt16LE(i*2)/32768
 const dest=path.join(target,info.language);mkdirSync(dest,{recursive:true})
 const bands:Float32Array[]=[]
 for(const effect of DEFAULT_CHAMELEON_POLICY.effects){
  const begin=performance.now(),result=effect.id==='original'?{pcm,durationMs:Math.ceil(pcm.length*1000/CHAMELEON_RATE),effectiveSpeed:1}:processChameleonPcm(pcm,effect.params,15)
  const bytes=Buffer.from(chameleonWav(result.pcm)),filename=effect.id+'.wav'
  writeFileSync(path.join(dest,filename),bytes)
  let peak=0,energy=0;for(const v of result.pcm){peak=Math.max(peak,Math.abs(v));energy+=v*v}
  results.push({language:info.language,effect:effect.name,id:effect.id,durationMs:result.durationMs,speed:result.effectiveSpeed,processingMs:Math.round(performance.now()-begin),peak,rms:Math.sqrt(energy/result.pcm.length),sha256:sha(bytes)})
  bands.push(result.pcm.slice(CHAMELEON_RATE/2,Math.min(result.pcm.length,CHAMELEON_RATE*3.5)),new Float32Array(CHAMELEON_RATE/3))
 }
 const montage=new Float32Array(bands.reduce((n,x)=>n+x.length,0));let offset=0;for(const band of bands){montage.set(band,offset);offset+=band.length}
 writeFileSync(path.join(dest,'comparison-short.wav'),Buffer.from(chameleonWav(montage)))
 writeFileSync(path.join(dest,'LICENSE.txt'),[info.author,info.page,info.license,info.licenseUrl,'Changes: 2s–14s excerpt converted to mono PCM; seven DSP variants, plus unmodified PCM excerpt. Comparison is the first short excerpt of each variant in default catalog order. These audio derivatives are redistributed under the same source license. No endorsement is implied.','Source SHA-256: '+sha(readFileSync(src))].join('\n')+'\n')
}
writeFileSync(path.join(target,'measurements.json'),JSON.stringify({sources,results},null,2))
console.info(JSON.stringify(results))