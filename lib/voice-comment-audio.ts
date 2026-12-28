import { execFile } from 'node:child_process'
import { access,constants as fsConstants,mkdtemp,readFile,rmdir,stat,unlink,writeFile } from 'node:fs/promises'
import { isAbsolute,join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { getFfmpegExecutable } from '@/lib/live-photo-ffmpeg'
import { resolveWebPostVideoProbe } from '@/lib/web-post-video-probe-runtime'

const AUDIO_RATE=24_000,MAX_SECONDS=60,MAX_PCM=(MAX_SECONDS+2)*AUDIO_RATE*2,WAVEFORM_BINS=80
const COMMON=['-nostdin','-v','error','-xerror','-max_alloc','16777216','-threads','1']
type Format={demuxer:string;formats:readonly string[];codecs:readonly string[]}
const formats:Readonly<Record<string,Format>>={
 'audio/webm':{demuxer:'matroska',formats:['matroska','webm'],codecs:['opus']},
 'audio/ogg':{demuxer:'ogg',formats:['ogg'],codecs:['opus']},
 'audio/mp4':{demuxer:'mov',formats:['mov','mp4','m4a'],codecs:['aac']},
 'audio/m4a':{demuxer:'mov',formats:['mov','mp4','m4a'],codecs:['aac']},
 'audio/x-m4a':{demuxer:'mov',formats:['mov','mp4','m4a'],codecs:['aac']},
 'audio/wav':{demuxer:'wav',formats:['wav'],codecs:['pcm_s16le','pcm_s24le','pcm_s32le','pcm_f32le','pcm_u8']},
 'audio/x-wav':{demuxer:'wav',formats:['wav'],codecs:['pcm_s16le','pcm_s24le','pcm_s32le','pcm_f32le','pcm_u8']},
}
export class VoiceAudioError extends Error{constructor(readonly code:string,readonly status=400){super(code);this.name='VoiceAudioError'}}
export type VerifiedVoiceAudio={bytes:Buffer;durationMs:number;contentType:'audio/mp4';codec:'aac';size:number;sha256:string;waveform:number[];hasAudibleSignal:boolean}
type AudioTools={ffmpeg:string;ffprobe:string}
async function executable(path:string|null|undefined){if(!path||!isAbsolute(path))throw new VoiceAudioError('VOICE_AUDIO_PROCESSOR_UNAVAILABLE',503);try{const f=await stat(path);if(!f.isFile())throw Error();await access(path,fsConstants.X_OK);return path}catch{throw new VoiceAudioError('VOICE_AUDIO_PROCESSOR_UNAVAILABLE',503)}}
export async function voiceAudioTools():Promise<AudioTools>{
 const ffmpeg=process.env.VOICE_COMMENT_FFMPEG_PATH?.trim()||getFfmpegExecutable()
 // Independent readiness: voice must not inherit an unrelated video feature's OFF switch.
 const ffprobe=resolveWebPostVideoProbe({...process.env,WEB_POST_VIDEO_PROCESSOR_READY:'1',WEB_POST_VIDEO_FFPROBE_PATH:process.env.VOICE_COMMENT_FFPROBE_PATH?.trim()||process.env.WEB_POST_VIDEO_FFPROBE_PATH})
 return {ffmpeg:await executable(ffmpeg),ffprobe:await executable(ffprobe)}
}
function run(bin:string,args:string[],maxBuffer:number,code:string):Promise<Buffer>{
 return new Promise((resolve,reject)=>execFile(bin,args,{encoding:'buffer',timeout:15_000,maxBuffer,windowsHide:true},(error,stdout)=>{
  if(error){reject(new VoiceAudioError((error as NodeJS.ErrnoException).code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'VOICE_AUDIO_DURATION_LIMIT':code));return}
  resolve(Buffer.isBuffer(stdout)?stdout:Buffer.from(stdout))
 }))
}
async function probe(tool:AudioTools,file:string,expected:Format){
 const data=await run(tool.ffprobe,['-v','error','-protocol_whitelist','file,pipe','-f',expected.demuxer,'-show_entries','format=format_name,duration:stream=codec_type,codec_name','-of','json','-i',file],256*1024,'VOICE_AUDIO_FORMAT_INVALID')
 let result:{streams?:{codec_type?:string;codec_name?:string}[];format?:{format_name?:string;duration?:string}}
 try{result=JSON.parse(data.toString('utf8'))}catch{throw new VoiceAudioError('VOICE_AUDIO_FORMAT_INVALID')}
 const stream=result.streams?.[0],names=result.format?.format_name?.split(',')??[]
 if(result.streams?.length!==1||stream?.codec_type!=='audio'||!expected.codecs.includes(stream.codec_name??'')||!expected.formats.some(name=>names.includes(name)))throw new VoiceAudioError('VOICE_AUDIO_FORMAT_INVALID')
 return {seconds:Number(result.format?.duration)}
}
async function decode(tool:AudioTools,file:string,format:Format){
 const pcm=await run(tool.ffmpeg,[...COMMON,'-protocol_whitelist','file,pipe','-f',format.demuxer,'-i',file,'-map','0:a:0','-vn','-sn','-dn','-ac','1','-ar',String(AUDIO_RATE),'-c:a','pcm_s16le','-f','s16le','pipe:1'],MAX_PCM,'VOICE_AUDIO_DECODE_FAILED')
 if(!pcm.length||pcm.length%2!==0)throw new VoiceAudioError('VOICE_AUDIO_DECODE_FAILED')
 return pcm
}
/** Actual decoded 16-bit PCM peaks. No random values or client-provided waveform. */
export function voiceWaveform(pcm:Buffer,bins=WAVEFORM_BINS){
 if(!Number.isSafeInteger(bins)||bins<16||bins>128||pcm.length<2||pcm.length%2!==0)throw new VoiceAudioError('VOICE_AUDIO_WAVEFORM_INVALID')
 const samples=pcm.length/2,peaks:number[]=[]
 let global=0
 for(let i=0;i<bins;i++){
  const from=Math.floor(i*samples/bins),through=Math.max(from+1,Math.floor((i+1)*samples/bins))
  let peak=0
  for(let j=from;j<Math.min(samples,through);j++)peak=Math.max(peak,Math.abs(pcm.readInt16LE(j*2)))
  peaks.push(peak);global=Math.max(global,peak)
 }
 return {waveform:peaks.map(peak=>global?Math.min(255,Math.round(255*peak/global)):0),hasAudibleSignal:global>=64}
}
/** Force a supported audio-only demuxer, independently decode complete input at a bounded
 * sampling rate, then encode verified mono AAC solely after the original fits permission.
 * Do not slice an overlong source into an apparently eligible file. The metadata of the
 * final server-generated MP4 controls playback duration; allow only tiny AAC padding
 * in the decoder output and use playable final PCM for waveform calculation. */
export async function normalizeVoiceCommentAudio(input:{bytes:Buffer;declaredMime:string;maxSeconds:15|30|45|60;maxBytes:number},tools?:AudioTools):Promise<VerifiedVoiceAudio>{
 if(!Number.isSafeInteger(input.maxBytes)||input.maxBytes<1||input.maxBytes>5*1024*1024||!Buffer.isBuffer(input.bytes)||input.bytes.length<1||input.bytes.length>input.maxBytes)throw new VoiceAudioError('VOICE_AUDIO_SIZE_LIMIT',413)
 if(![15,30,45,60].includes(input.maxSeconds))throw new VoiceAudioError('VOICE_AUDIO_PERMISSION_INVALID',403)
 const mime=input.declaredMime.toLowerCase().split(';')[0].trim(),format=formats[mime]
 if(!format)throw new VoiceAudioError('VOICE_AUDIO_MIME_UNSUPPORTED',415)
 const bin=tools??await voiceAudioTools(),dir=await mkdtemp(join(tmpdir(),'ecfc-voice-')),src=join(dir,'source.input'),raw=join(dir,'source.pcm'),out=join(dir,'canonical.m4a')
 try{
  await writeFile(src,input.bytes,{flag:'wx',mode:0o600})
  await probe(bin,src,format)
  const pcm=await decode(bin,src,format),samples=pcm.length/2,sourceMs=Math.ceil(samples*1000/AUDIO_RATE)
  if(sourceMs<1000)throw new VoiceAudioError('VOICE_AUDIO_TOO_SHORT')
  if(sourceMs>input.maxSeconds*1000||sourceMs>60_000)throw new VoiceAudioError('VOICE_AUDIO_DURATION_LIMIT')
  await writeFile(raw,pcm,{flag:'wx',mode:0o600})
  const seconds=(samples/AUDIO_RATE).toFixed(6)
  await run(bin.ffmpeg,[...COMMON,'-protocol_whitelist','file,pipe','-f','s16le','-ar',String(AUDIO_RATE),'-ac','1','-i',raw,'-map','0:a:0','-c:a','aac','-b:a','40k','-ar',String(AUDIO_RATE),'-ac','1','-t',seconds,'-movflags','+faststart','-f','mp4',out],256*1024,'VOICE_AUDIO_ENCODE_FAILED')
  const size=(await stat(out)).size
  if(size<1||size>input.maxBytes)throw new VoiceAudioError('VOICE_AUDIO_SIZE_LIMIT',413)
  const finalFormat=formats['audio/mp4']
  const verified=await probe(bin,out,finalFormat),finalPcm=await decode(bin,out,finalFormat)
  if(!Number.isFinite(verified.seconds)||verified.seconds<=0)throw new VoiceAudioError('VOICE_AUDIO_DECODE_FAILED')
  const durationMs=Math.ceil(verified.seconds*1000-1e-6),decodedMs=(finalPcm.length/2)*1000/AUDIO_RATE
  if(durationMs<1000||durationMs>input.maxSeconds*1000||durationMs>60_000)throw new VoiceAudioError('VOICE_AUDIO_DURATION_LIMIT')
  if(Math.abs(durationMs-sourceMs)>60||decodedMs+20<durationMs||decodedMs-durationMs>100)throw new VoiceAudioError('VOICE_AUDIO_DURATION_MISMATCH')
  const playable=finalPcm.subarray(0,Math.min(finalPcm.length,Math.round(verified.seconds*AUDIO_RATE)*2))
  const metadata=voiceWaveform(playable),bytes=await readFile(out)
  if(bytes.length!==size)throw new VoiceAudioError('VOICE_AUDIO_ENCODE_FAILED')
  return {bytes,durationMs,contentType:'audio/mp4',codec:'aac',size,sha256:createHash('sha256').update(bytes).digest('hex'),...metadata}
 }finally{for(const file of [src,raw,out])await unlink(file).catch(()=>{});await rmdir(dir).catch(()=>{})}
}
