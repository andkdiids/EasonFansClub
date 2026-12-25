import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import COS from 'cos-nodejs-sdk-v5'
import {putVerifiedCosFile} from '../lib/verified-cos-file'

test('pinned COS SDK streams exact bytes, retries ACL with a fresh file, and aborts timeout/cancellation on loopback only', {timeout:20000},async()=>{
 const folder=await mkdtemp(join(tmpdir(),'verified-cos-http-')),path=join(folder,'fixture.gif')
 const raw=Buffer.alloc(2*1024*1024,73),hash=createHash('sha256').update(raw).digest('hex')
 await writeFile(path,raw)
 const attempts:{key:string;acl:string|undefined;digest:string;bytes:number}[]=[]
 let holdResponse=false,forceAclDenied=false,forceServerError=false,closed=0,receivedStart=0
 const server=createServer((req,res)=>{
   receivedStart++
   let bytes=0;const h=createHash('sha256')
   req.on('data',data=>{bytes+=data.length;h.update(data)})
   req.on('end',()=>{attempts.push({key:req.url!,acl:typeof req.headers['x-cos-acl']==='string'?req.headers['x-cos-acl']:undefined,digest:h.digest('hex'),bytes})
     if(holdResponse)return
     res.statusCode=forceServerError?500:forceAclDenied&&req.headers['x-cos-acl']?403:200
     res.setHeader('etag','"synthetic"')
     res.end(res.statusCode===403?'<Error><Code>AccessDenied</Code><Message>fixture ACL</Message></Error>':'')
   })
   res.on('close',()=>{closed++})
 })
 try{
   await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
   const address=server.address();assert.ok(address&&typeof address!=='string')
   const client=()=>{const cos=new COS({SecretId:'fixture-only',SecretKey:'fixture-only',Domain:'127.0.0.1:'+address.port,Protocol:'http:',Timeout:5000,FollowRedirect:false});cos.on('before-send',(params:{url:string})=>assert.equal(new URL(params.url).origin,'http://127.0.0.1:'+address.port));return cos}
   const params={Bucket:'fixture-123456789',Region:'ap-guangzhou',Key:'verified.gif',ContentType:'image/gif',CacheControl:'public, max-age=31536000, immutable',ACL:'public-read' as const}
   const file={path,bytes:raw.length,signal:new AbortController().signal}
   forceAclDenied=true
   await putVerifiedCosFile(client(),params,file)
   assert.deepEqual(attempts,[{key:'/verified.gif',acl:'public-read',digest:hash,bytes:raw.length},{key:'/verified.gif',acl:undefined,digest:hash,bytes:raw.length}])
   await assert.rejects(()=>putVerifiedCosFile(client(),params,{...file,bytes:raw.length+1}),/VERIFIED_FILE_SIZE_INVALID/)
   assert.equal(attempts.length,2)
   forceAclDenied=false;forceServerError=true
   await assert.rejects(()=>putVerifiedCosFile(client(),params,file))
   assert.equal(attempts.length,3,'stream network errors must not replay an exhausted body')
   forceServerError=false;holdResponse=true
   await assert.rejects(()=>putVerifiedCosFile(client(),params,file,250))
   const aborter=new AbortController()
   const prior=receivedStart
   const pending=putVerifiedCosFile(client(),params,{...file,signal:aborter.signal})
   for(let retry=0;receivedStart===prior&&retry<100;retry++)await new Promise(resolve=>setTimeout(resolve,10))
   assert.ok(receivedStart>prior)
   aborter.abort(Error('fixture cancellation'));await assert.rejects(()=>pending,/fixture cancellation/)
   for(let retry=0;closed<5&&retry<100;retry++)await new Promise(resolve=>setTimeout(resolve,10))
   assert.ok(closed>=5,'SDK cancellation must close response sockets, not only reject wrapper')
   const canceledBefore=new AbortController();canceledBefore.abort()
   const seen=receivedStart
   await assert.rejects(()=>putVerifiedCosFile(client(),params,{...file,signal:canceledBefore.signal}))
   assert.equal(receivedStart,seen)
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await unlink(path);await rmdir(folder)}
})
