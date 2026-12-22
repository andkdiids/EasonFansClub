import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp,writeFile,unlink,rmdir } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { getFfmpegPath } from './guess-song-audio'
import { MUSIC_AUDIO_MAX_FILE_SIZE } from './music-upload-constraints'
const exec=promisify(execFile)
const rate=44100,channels=2,frameBytes=channels*2
export type CdClipRange={startMs:number;durationMs:number}
type ApprovedInterval={startMs:number;endMs:number;approved:boolean;expiresAtMs:number}
function safeMs(v:number){return Number.isSafeInteger(v)&&v>=0}
export function clipWithinApprovedInterval(range:CdClipRange,rights:ApprovedInterval,now=Date.now()){
  return rights.approved===true && [range.startMs,range.durationMs,rights.startMs,rights.endMs,rights.expiresAtMs,now].every(safeMs)
    && range.durationMs>0 && range.durationMs<=60000 && now<rights.expiresAtMs
    && range.startMs>=rights.startMs && Number.isSafeInteger(range.startMs+range.durationMs)
    && range.startMs+range.durationMs<=rights.endMs
}
function wrapPcm(pcm:Buffer){
  const header=Buffer.alloc(44)
  header.write('RIFF',0);header.writeUInt32LE(pcm.length+36,4);header.write('WAVEfmt ',8)
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(channels,22)
  header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*frameBytes,28);header.writeUInt16LE(frameBytes,32)
  header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40)
  return Buffer.concat([header,pcm])
}
/** Trusted server callers must resolve rights against the selected source revision before calling.
 * The client must never supply the rights record or source bytes. The returned WAV is physically
 * bounded, even when the browser's timers stop, and never contains an untrimmed source.
 */
export async function createApprovedCdClip(source:Buffer,range:CdClipRange,rights:ApprovedInterval) {
  if(!clipWithinApprovedInterval(range,rights)||!source.length||source.length>MUSIC_AUDIO_MAX_FILE_SIZE)
    throw new Error('CD preview interval is not authorized')
  const folder=await mkdtemp(path.join(tmpdir(),'ecfc-cd-clip-'))
  const input=path.join(folder,'audio-source')
  try {
    await writeFile(input,source)
    const frameLimit=Math.floor(range.durationMs*rate/1000)
    const maxBytes=frameLimit*frameBytes
    const {stdout}=await exec(getFfmpegPath(),['-nostdin','-hide_banner','-loglevel','error','-i',input,
      '-ss',(range.startMs/1000).toFixed(3),'-t',(range.durationMs/1000).toFixed(3),'-map','0:a:0',
      '-vn','-sn','-dn','-ac',String(channels),'-ar',String(rate),'-acodec','pcm_s16le','-f','s16le','pipe:1'],
      {encoding:'buffer',timeout:120000,maxBuffer:maxBytes+1024*1024,windowsHide:true})
    const length=Math.min(maxBytes,stdout.length-stdout.length%frameBytes)
    const durationMs=Math.floor(length/frameBytes*1000/rate)
    if(durationMs<1||!clipWithinApprovedInterval(range,rights))throw new Error('CD preview no longer available')
    return {bytes:wrapPcm(stdout.subarray(0,length)),durationMs,sourceStartMs:range.startMs,contentType:'audio/wav' as const}
  }finally{
    await unlink(input).catch(()=>undefined)
    await rmdir(folder).catch(()=>undefined)
  }
}
