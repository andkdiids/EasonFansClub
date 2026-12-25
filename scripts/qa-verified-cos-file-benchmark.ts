import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtemp,open,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
/** Reproducible transport-only benchmark; synthetic bytes, dummy key, actual SDK
 * PUT to loopback. Separate child per mode eliminates cross-run heap reuse. */
async function main(){
 const folder=await mkdtemp(join(tmpdir(),'verified-gif-benchmark-')),file=join(folder,'raw.gif')
 const received:{digest:string;bytes:number;key:string}[]=[]
 const server=createServer((request,response)=>{
  let bytes=0;const hash=createHash('sha256')
  request.on('data',chunk=>{bytes+=chunk.length;hash.update(chunk)})
  request.on('end',()=>{received.push({key:request.url!,bytes,digest:hash.digest('hex')});response.setHeader('etag','"fixture"');response.end('')})
 })
 try{
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const address=server.address();assert.ok(address&&typeof address!=='string')
  const block=randomBytes(1024*1024)
  for(const size of [32,64,128]){
   const bytes=size*block.length,hash=createHash('sha256'),handle=await open(file,'w')
   try{for(let i=0;i<size;i++){const result=await handle.write(block);assert.equal(result.bytesWritten,block.length);hash.update(block)}}finally{await handle.close()}
   const digest=hash.digest('hex')
   for(const mode of ['buffer','stream']){
    const before=received.length
    const {stdout}=await promisify(execFile)(process.execPath,['--import','tsx','tests/fixtures/verified-cos-benchmark-worker.ts',mode,String(address.port),file,String(bytes)],{timeout:150000})
    assert.equal(received.length,before+1);assert.deepEqual(received.at(-1),{key:'/'+mode+'.gif',bytes,digest})
    console.log(JSON.stringify({...JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!),sha256:digest,verified:true}))
   }
  }
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await unlink(file).catch(()=>{});await rmdir(folder)}
}
main().catch(error=>{console.error(error);process.exitCode=1})
