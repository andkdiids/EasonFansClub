import assert from 'node:assert/strict'
import { createHash,createHmac,timingSafeEqual } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync,readFileSync } from 'node:fs'
import { createServer as httpServer,type IncomingMessage } from 'node:http'
import { createServer as httpsServer,request as httpsRequest } from 'node:https'
import { connect,type Socket } from 'node:net'
import { join } from 'node:path'

export const qaBucket='ecfc-topic-qa-1000000000'
export const qaRegion='ap-guangzhou'
export const qaHost=qaBucket+'.cos.'+qaRegion+'.myqcloud.com'
export const qaSecretId='synthetic-topic-private-qa-id'
export const qaSecretKey='synthetic-topic-private-qa-key-never-cloud'
const enc=(v:string)=>encodeURIComponent(v).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())
const sha1=(v:string)=>createHash('sha1').update(v).digest('hex')
const hmac=(k:string,v:string)=>createHmac('sha1',k).update(v).digest('hex')
const keyPattern=/^\/topic-suggestions\/([A-Za-z0-9_-]{1,100})\/[a-f0-9-]{36}\.(?:png|jpeg)$/
function signed(req:IncomingMessage,pathname:string){
  const a=new URLSearchParams(req.headers.authorization??'')
  if(a.get('q-sign-algorithm')!=='sha1'||a.get('q-ak')!==qaSecretId||a.get('q-url-param-list')!=='')return false
  const keyTime=a.get('q-key-time')??'',signTime=a.get('q-sign-time')??''
  const [begin,end]=signTime.split(';').map(Number),now=Math.floor(Date.now()/1000)
  if(!Number.isSafeInteger(begin)||!Number.isSafeInteger(end)||begin>now+5||end<now||end-begin>1800||keyTime!==signTime)return false
  const headerList=(a.get('q-header-list')??'').split(';')
  if(!headerList.includes('host'))return false
  if(req.method==='PUT'&&(!headerList.includes('content-type')||!headerList.includes('content-length')||!headerList.includes('x-cos-acl')))return false
  const pairs=headerList.map(name=>[name,req.headers[name]] as const)
  if(pairs.some(([,v])=>typeof v!=='string'))return false
  const h=pairs.map(([name,v])=>name+'='+enc(v as string)).join('&')
  const expected=hmac(hmac(qaSecretKey,keyTime),['sha1',signTime,sha1([req.method!.toLowerCase(),pathname,'',h,''].join('\n')),''].join('\n'))
  const actual=a.get('q-signature')??''
  return /^[a-f0-9]{40}$/.test(actual)&&timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(actual,'hex'))
}

export async function startSuggestionPrivateStore(directory:string){
  const cert=join(directory,'suggestion-ca.pem'),key=join(directory,'suggestion-key.pem')
  const gitOpenSsl='C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
  const openssl=process.platform==='win32'&&existsSync(gitOpenSsl)?gitOpenSsl:'openssl'
  execFileSync(openssl,['req','-x509','-nodes','-newkey','rsa:2048','-keyout',key,'-out',cert,'-subj','/CN='+qaHost,'-addext','subjectAltName=DNS:'+qaHost,'-days','1'],{stdio:'ignore',windowsHide:true})
  const allowed=new Set<string>(),objects=new Map<string,{body:Buffer;type:string}>()
  const metrics={puts:0,gets:0,heads:0,deletes:0,unsignedDenied:0,rejected:0,gatewayDenied:0,blockedProxy:0}
  const sockets=new Set<Socket>()
  const track=(socket:Socket)=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket))}
  const storage=httpsServer({key:readFileSync(key),cert:readFileSync(cert)},async(req,res)=>{
    try{
      const url=new URL(req.url??'/', 'https://'+qaHost),pathname=url.pathname,match=pathname.match(keyPattern)
      if(req.headers.host!==qaHost||url.search||!match||!allowed.has(match[1])){metrics.rejected++;req.resume();res.writeHead(403).end();return}
      if(!signed(req,pathname)){
        if(!req.headers.authorization)metrics.unsignedDenied++;else metrics.rejected++
        req.resume();res.writeHead(403,{'content-type':'application/xml'}).end('<Error><Code>AccessDenied</Code></Error>');return
      }
      if(req.method==='PUT'){
        const type=req.headers['content-type'],size=Number(req.headers['content-length'])
        if(req.headers['x-cos-acl']!=='private'||req.headers['cache-control']!=='private, no-store, max-age=0'||!['image/png','image/jpeg'].includes(String(type))||!Number.isSafeInteger(size)||size<1||size>1024*1024||objects.has(pathname)||objects.size>=8){metrics.rejected++;req.resume();res.writeHead(403).end();return}
        const chunks:Buffer[]=[];let length=0
        for await(const chunk of req){length+=chunk.length;if(length>size){metrics.rejected++;res.writeHead(400).end();return}chunks.push(chunk)}
        if(length!==size){metrics.rejected++;res.writeHead(400).end();return}
        const body=Buffer.concat(chunks);objects.set(pathname,{body,type:String(type)});metrics.puts++
        res.writeHead(200,{'etag':'"'+createHash('md5').update(body).digest('hex')+'"','x-cos-request-id':'synthetic-private-put'}).end()
      }else if(req.method==='GET'||req.method==='HEAD'){
        const object=objects.get(pathname)
        if(!object){res.writeHead(404,{'content-type':'application/xml'}).end('<Error><Code>NoSuchKey</Code></Error>');return}
        if(req.method==='GET')metrics.gets++;else metrics.heads++
        res.writeHead(200,{'content-type':object.type,'content-length':String(object.body.length),'cache-control':'private, no-store','x-cos-request-id':'synthetic-private-get'})
        res.end(req.method==='GET'?object.body:undefined)
      }else if(req.method==='DELETE'){
        objects.delete(pathname);metrics.deletes++;res.writeHead(204,{'x-cos-request-id':'synthetic-private-delete'}).end()
      }else{metrics.rejected++;res.writeHead(405).end()}
    }catch{metrics.rejected++;if(!res.headersSent)res.writeHead(500);res.end()}
  })
  storage.on('connection',track)
  await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve))
  const addr=storage.address();assert.ok(addr&&typeof addr!=='string')
  let phase='start';const blockedTargets:Record<string,number>=Object.create(null)
  // Diagnostics retain only the request kind, known fixture/public target
  // class, or a hash of a validated hostname. Never log raw URL or headers.
  function blockProxy(kind:'HTTP'|'CONNECT',authority:string|undefined){
    metrics.blockedProxy++
    let classification='malformed'
    try {
      const target=new URL(kind==='CONNECT'?'https://'+authority:(authority??''))
      const host=target.hostname.toLowerCase()
      if(!/^[a-z0-9.:-]+$/.test(host)||host.length>253)throw Error()
      if(host==='registry.npmjs.org')classification=kind==='HTTP'&&target.pathname==='/-/package/next/dist-tags'?'next-dist-tags':'npm-registry'
      else if(host===qaHost)classification='fixture-cos'
      else if(host.endsWith('.myqcloud.com'))classification='other-qcloud'
      else if(['localhost','127.0.0.1','::1'].includes(host))classification='loopback'
      else classification='other-host-'+createHash('sha256').update(host).digest('hex').slice(0,16)
    }catch{}
    const label=phase+':'+kind+':'+classification
    blockedTargets[label]=(blockedTargets[label]??0)+1
    console.log('TOPIC_SUGGESTION_PROXY_DENIED',label)
  }
  const proxy=httpServer((req,res)=>{blockProxy('HTTP',req.url);res.writeHead(403).end()})
  proxy.on('connection',track)
  proxy.on('connect',(req,client,head)=>{
    if(req.url!==qaHost+':443'){blockProxy('CONNECT',req.url);client.end('HTTP/1.1 403 Forbidden\r\n\r\n');return}
    const upstream=connect(addr.port,'127.0.0.1',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client)})
    track(upstream);upstream.on('error',()=>client.destroy());client.on('error',()=>upstream.destroy());upstream.on('close',()=>client.destroy());client.on('close',()=>upstream.destroy())
  })
  await new Promise<void>(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  const proxyAddr=proxy.address();assert.ok(proxyAddr&&typeof proxyAddr!=='string')
  // A separate synthetic public gateway must never forward the private path.
  const gateway=httpServer((req,res)=>{const match=(req.url??'').match(keyPattern);if(match&&allowed.has(match[1]))metrics.gatewayDenied++;res.writeHead(403).end()})
  gateway.on('connection',track);await new Promise<void>(resolve=>gateway.listen(0,'127.0.0.1',resolve))
  const gatewayAddr=gateway.address();assert.ok(gatewayAddr&&typeof gatewayAddr!=='string')
  return {cert,proxyUrl:'http://127.0.0.1:'+proxyAddr.port,metrics,blockedTargets,
    setPhase(value:'build'|'startup'|'fixture-program'|'upload'|'read-before-submit'|'submission'|'read-after-submit'|'final') {phase=value},
    allowActivity(id:string){assert.match(id,/^[A-Za-z0-9_-]{1,100}$/);allowed.add(id)},
    hasObject(key:string){return objects.has('/'+key)},
    unsignedObjectStatus(key:string){
      const pathname='/'+key;assert.ok(keyPattern.test(pathname)&&allowed.has(pathname.match(keyPattern)![1]))
      return new Promise<number>((resolve,reject)=>{const req=httpsRequest({hostname:'127.0.0.1',port:addr.port,servername:qaHost,ca:readFileSync(cert),headers:{host:qaHost},path:pathname},res=>{res.resume();resolve(res.statusCode??0)});req.on('error',reject);req.end()})
    },
    async gatewayStatus(key:string){const pathname='/'+key;assert.ok(keyPattern.test(pathname)&&allowed.has(pathname.match(keyPattern)![1]));const r=await fetch('http://127.0.0.1:'+gatewayAddr.port+pathname);await r.body?.cancel();return r.status},
    async close(){for(const socket of sockets)socket.destroy();await Promise.all([storage,proxy,gateway].map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))))}
  }
}
