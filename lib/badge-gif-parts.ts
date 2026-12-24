import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, realpath, readFile, link, unlink, rmdir, stat, open, readdir, statfs } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BADGE_GIF_MAX_SOURCE_BYTES } from './badge-gif-source-disk'
import { BadgeGifUploadError, spoolBadgeGifSource } from './badge-gif-source-upload'

export const BADGE_GIF_PART_BYTES = 4 * 1024 * 1024
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const digest = /^[a-f0-9]{64}$/
const err = (code:string,status=409)=>new BadgeGifUploadError(status,code)
export const badgeGifPartCount=(bytes:number)=>Math.ceil(bytes/BADGE_GIF_PART_BYTES)
export function badgeGifPartLength(bytes:number, index:number) {
  if(!Number.isSafeInteger(bytes)||bytes<14||bytes>BADGE_GIF_MAX_SOURCE_BYTES||!Number.isSafeInteger(index)||index<0||index>=badgeGifPartCount(bytes)) throw err('BADGE_GIF_PART_INVALID',400)
  return Math.min(BADGE_GIF_PART_BYTES,bytes-index*BADGE_GIF_PART_BYTES)
}
export function createBadgeGifPartStore(root=process.env.BADGE_GIF_SOURCE_DIR?.trim(),prefix:'parts-'|'activity-parts-'='parts-') {
  if(!root||!isAbsolute(root))return null
  async function folder(id:string, create=false){
    if(!uuid.test(id)||await realpath(root!)!==root)throw err('BADGE_GIF_PART_INVALID',400)
    const path=join(root!,prefix+id)
    if(create)await mkdir(path,{mode:0o700}).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='EEXIST')throw e})
    if(await realpath(path)!==path)throw err('BADGE_GIF_STORAGE_UNAVAILABLE',503)
    return path
  }
  async function checkPart(path:string,len:number){
    const info=await stat(path)
    if(!info.isFile()||info.size!==len)throw err('BADGE_GIF_PART_INVALID')
    return createHash('sha256').update(await readFile(path)).digest('hex')
  }
  return {
    async ids(){if(await realpath(root!)!==root)throw err('BADGE_GIF_STORAGE_UNAVAILABLE',503);return (await readdir(root!)).filter(name=>name.startsWith(prefix)&&uuid.test(name.slice(prefix.length))).map(name=>name.slice(prefix.length))},
    async ensure(id:string){await folder(id,true)},
    async contains(id:string){return Boolean(await folder(id).catch(()=>null))},
    async freeBytes(){const disk=await statfs(root!);return Number(disk.bavail)*Number(disk.bsize)},
    async status(id:string,bytes:number){
      let dir:string
      try{dir=await folder(id)}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return []; throw e}
      const result:{index:number;sha256:string}[]=[]
      for(let index=0;index<badgeGifPartCount(bytes);index++){
        try{result.push({index,sha256:await checkPart(join(dir,String(index)),badgeGifPartLength(bytes,index))})}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
      }
      return result
    },
    async put(id:string,bytes:number,index:number,expected:string,request:Request){
      const len=badgeGifPartLength(bytes,index)
      if(!digest.test(expected)||!request.body||request.headers.get('content-type')!=='application/octet-stream')throw err('BADGE_GIF_PART_INVALID',400)
      const dir=await folder(id,true), path=join(dir,String(index)), temp=join(dir,randomUUID()+'.tmp')
      const hash=createHash('sha256')
      let size=0
      try{
        async function* bounded(){
          for await(const chunk of Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0])){
            size+=chunk.byteLength
            if(size>len)throw err('BADGE_GIF_PART_INVALID',413)
            hash.update(chunk);yield chunk
          }
        }
        await pipeline(Readable.from(bounded()),createWriteStream(temp,{flags:'wx',mode:0o600}),{signal:AbortSignal.any([request.signal,AbortSignal.timeout(30_000)])})
        if(size!==len||hash.digest('hex')!==expected)throw err('BADGE_GIF_PART_INVALID',422)
        const fd=await open(temp,'r+')
        try{await fd.sync()}finally{await fd.close()}
        try{await link(temp,path)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
        if(process.platform!=='win32'){
          const directory=await open(dir,'r');try{await directory.sync()}finally{await directory.close()}
        }
        if(await checkPart(path,len)!==expected)throw err('BADGE_GIF_PART_CONFLICT')
      }finally{await unlink(temp).catch(()=>{})}
    },
    async assemble(id:string,bytes:number,path:string,signal:AbortSignal){
      const dir=await folder(id)
      async function* data(){
        for(let i=0;i<badgeGifPartCount(bytes);i++){
          const part=join(dir,String(i))
          await checkPart(part,badgeGifPartLength(bytes,i)).catch(()=>{throw err('BADGE_GIF_PARTS_INCOMPLETE')})
          yield* createReadStream(part,{signal})
        }
      }
      const body=Readable.toWeb(Readable.from(data())) as ReadableStream
      return spoolBadgeGifSource(new Request('http://localhost',{method:'POST',headers:{'Content-Type':'image/gif','Content-Length':String(bytes)},body,signal,duplex:'half'} as RequestInit),path)
    },
    async clear(id:string,bytes:number){
      const dir=await folder(id).catch(()=>null)
      if(!dir)return false
      for(let i=0;i<badgeGifPartCount(bytes);i++)await unlink(join(dir,String(i))).catch(()=>{})
      for(const file of await readdir(dir)){if(file.endsWith('.tmp')&&uuid.test(file.slice(0,-4)))await unlink(join(dir,file)).catch(()=>{})}
      try{await rmdir(dir);return true}catch{return false}
    },
  }
}
