import assert from 'node:assert/strict'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs'
import { stat, unlink } from 'node:fs/promises'
import { createServer as httpServer, type IncomingMessage } from 'node:http'
import { createServer as httpsServer, request as httpsRequest } from 'node:https'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

// Actual local HTTPS object storage endpoint, not a COS mock function. The
// real SDK signs and streams bytes. The closed CONNECT proxy maps ONLY the
// synthetic hostname to loopback and never opens an Internet connection.
export const qaBucket = 'ecfc-avatar-png-qa-1000000000'
export const qaRegion = 'ap-guangzhou'
export const qaHost = qaBucket + '.cos.' + qaRegion + '.myqcloud.com'
export const qaSecretId = 'synthetic-avatar-png-qa-id'
export const qaSecretKey = 'synthetic-avatar-png-qa-key-never-cloud'
const keyPattern = /^\/(avatar-frame-effect-png|avatar-frame-particles|avatar-frames)\/\d{4}-\d{2}\/[a-f0-9-]{36}\.png$/
const enc = (s:string) => encodeURIComponent(s).replace(/[!'()*]/g, c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())
const sha1 = (s:string) => createHash('sha1').update(s).digest('hex')
const hmac = (key:string,value:string) => createHmac('sha1',key).update(value).digest('hex')

function signedPut(req:IncomingMessage, pathname:string) {
  const a=new URLSearchParams(req.headers.authorization ?? '')
  if(a.get('q-sign-algorithm')!=='sha1'||a.get('q-ak')!==qaSecretId||a.get('q-url-param-list')!=='')return false
  const keyTime=a.get('q-key-time')??'',signTime=a.get('q-sign-time')??''
  const [start,end]=signTime.split(';').map(Number)
  const now=Math.floor(Date.now()/1000)
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>now+5||end<now||end-start>1800||keyTime!==signTime)return false
  const headerList=(a.get('q-header-list')??'').split(';')
  if(!headerList.includes('host')||!headerList.includes('content-type')||!headerList.includes('content-length'))return false
  const values=headerList.map(name=>[name,req.headers[name]] as const)
  if(values.some(([,value])=>typeof value!=='string'))return false
  const headerString=values.map(([name,value])=>name+'='+enc(value as string)).join('&')
  const expected=hmac(hmac(qaSecretKey,keyTime),['sha1', signTime, sha1(['put',pathname,'',headerString,''].join('\n')), ''].join('\n'))
  const actual=a.get('q-signature')??''
  return /^[a-f0-9]{40}$/.test(actual)&&timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(actual,'hex'))
}

export async function startAvatarPngObjectStore(directory:string) {
  const cert=join(directory,'object-ca.pem'),key=join(directory,'object-key.pem')
  const gitOpenSsl='C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
  const openssl=process.platform==='win32'&&existsSync(gitOpenSsl)?gitOpenSsl:'openssl'
  execFileSync(openssl,['req','-x509','-nodes','-newkey','rsa:2048','-keyout',key,'-out',cert,'-subj','/CN='+qaHost,'-addext','subjectAltName=DNS:'+qaHost,'-days','1'],{stdio:'ignore',windowsHide:true})
  const metrics={attempts:0,aclDenied:0,stored:0,rejected:0,reads:0,blockedProxy:0}
  const sockets=new Set<Socket>()
  const track=(socket:Socket)=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket))}
  const pathFor=(pathname:string)=>join(directory,pathname.slice(1).replaceAll('/','__'))
  let pauseNext: {entered:()=>void; released:Promise<void>}|null=null
  const storage=httpsServer({key:readFileSync(key),cert:readFileSync(cert)},async(req,res)=>{
    try{
      const pathname=new URL(req.url??'/', 'https://'+qaHost).pathname
      if(req.headers.host!==qaHost||!keyPattern.test(pathname)){metrics.rejected++;res.writeHead(403).end();return}
      const file=pathFor(pathname)
      if(req.method==='PUT'){
        metrics.attempts++
        if(!signedPut(req,pathname)||req.headers['content-type']!=='image/png'){metrics.rejected++;req.resume();res.writeHead(403).end();return}
        // Exercise real SDK ACL fallback with the original streamed file.
        if(req.headers['x-cos-acl']==='public-read'){
          for await(const _chunk of req){void _chunk}
          metrics.aclDenied++
          res.writeHead(403,{'content-type':'application/xml','x-cos-request-id':'synthetic-acl-denial'}).end('<Error><Code>AccessDenied</Code><Message>Fixture ACL rejected</Message></Error>')
          return
        }
        await pipeline(req,createWriteStream(file,{flags:'wx'}))
        const bytes=await stat(file)
        if(bytes.size!==Number(req.headers['content-length'])){await unlink(file);metrics.rejected++;res.writeHead(400).end();return}
        metrics.stored++
        if(pauseNext){const hold=pauseNext;pauseNext=null;hold.entered();await hold.released}
        res.writeHead(200,{'etag':'"'+createHash('md5').update(readFileSync(file)).digest('hex')+'"','x-cos-request-id':'synthetic-put'}).end()
      }else if(req.method==='GET'||req.method==='HEAD'){
        if(!existsSync(file)){res.writeHead(404).end();return}
        const bytes=await stat(file);metrics.reads++
        res.writeHead(200,{'content-type':'image/png','content-length':String(bytes.size)})
        if(req.method==='HEAD')res.end();else await pipeline(createReadStream(file),res)
      }else{metrics.rejected++;res.writeHead(405).end()}
    }catch{metrics.rejected++;if(!res.headersSent)res.writeHead(500);res.end()}
  })
  storage.on('connection',track)
  await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve))
  const storageAddr=storage.address();assert.ok(storageAddr&&typeof storageAddr!=='string')
  const proxy=httpServer((_,res)=>{metrics.blockedProxy++;res.writeHead(403).end()})
  proxy.on('connection',track)
  proxy.on('connect',(req,client,head)=>{
    if(req.url!==qaHost+':443'){metrics.blockedProxy++;client.end('HTTP/1.1 403 Forbidden\r\n\r\n');return}
    const upstream=connect(storageAddr.port,'127.0.0.1',()=>{
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if(head.length)upstream.write(head)
      client.pipe(upstream);upstream.pipe(client)
    })
    track(upstream)
    upstream.on('error',()=>client.destroy());client.on('error',()=>upstream.destroy())
    upstream.on('close',()=>client.destroy());client.on('close',()=>upstream.destroy())
  })
  await new Promise<void>(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  const proxyAddr=proxy.address();assert.ok(proxyAddr&&typeof proxyAddr!=='string')
  return {
    cert, proxyUrl:'http://127.0.0.1:'+proxyAddr.port, metrics,
    holdNext(){
      let entered!:()=>void,release!:()=>void
      const reached=new Promise<void>(resolve=>{entered=resolve})
      const released=new Promise<void>(resolve=>{release=resolve})
      pauseNext={entered,released}
      return {reached,release}
    },
    read(url:string){
      const target=new URL(url)
      assert.equal(target.hostname,qaHost);assert.equal(target.protocol,'https:')
      assert.ok(keyPattern.test(target.pathname))
      return new Promise<Buffer>((resolve,reject)=>{
        const request=httpsRequest({hostname:'127.0.0.1',port:storageAddr.port,servername:qaHost,ca:readFileSync(cert),path:target.pathname,headers:{host:qaHost}},res=>{
          if(res.statusCode!==200){res.resume();reject(Error('local object read failed: '+res.statusCode));return}
          const chunks:Buffer[]=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve(Buffer.concat(chunks)));res.on('error',reject)
        })
        request.on('error',reject);request.end()
      })
    },
    async close(){for(const socket of sockets)socket.destroy();await Promise.all([new Promise<void>(resolve=>proxy.close(()=>resolve())),new Promise<void>(resolve=>storage.close(()=>resolve()))])},
  }
}
