import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
export const packetHttpPath='/api/redemption-codes/packets'
const busy={ok:false,code:'PACKET_BUSY',message:'活动火爆，请稍后再试。'}
function json(response:ServerResponse,status:number,body:object,extra:Record<string,string>={}) {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',...extra})
  response.end(JSON.stringify(body))
}
export function boundedPacketDatabaseUrl(raw:string) {
  const url=new URL(raw)
  if(url.protocol!=='mysql:'||!url.hostname||!url.username||!url.pathname.slice(1))throw Error('Invalid packet database configuration')
  // Retain existing identity, TLS and all other DB security settings.
  url.searchParams.set('connection_limit','4')
  url.searchParams.set('pool_timeout','2')
  url.searchParams.set('connect_timeout','3')
  return url.toString()
}
type Dispatch=(request:IncomingMessage,response:ServerResponse)=>void|Promise<void>
export function createPacketHttpServer(dispatch:Dispatch,release:string,isHeld:()=>boolean) {
  let active=0
  let draining=false
  let onDispatchSettled:()=>void=()=>{}
  let drainPromise:Promise<boolean>|undefined
  const ref=createServer({maxHeaderSize:16*1024,headersTimeout:5000,requestTimeout:8000,connectionsCheckingInterval:1000,keepAliveTimeout:2000},async(request,response)=>{
    const target=request.url??''
    if(request.method==='GET'&&target==='/healthz'){json(response,200,{ok:true,service:'redemption-packet-http',release});return}
    if(target.split('?')[0]!==packetHttpPath||target.includes('#')){json(response,404,{ok:false},{Connection:'close'});return}
    if(request.method!=='GET'&&request.method!=='POST'){json(response,405,{ok:false},{Allow:'GET, POST',Connection:'close'});return}
    const length=request.headers['content-length']
    if(request.headers['transfer-encoding']||(request.method==='POST'&&length==null)){json(response,411,{ok:false},{Connection:'close'});return}
    if((length!=null&&Number(length)>8192)||(request.method==='GET'&&Number(length??0)>0)){json(response,413,{ok:false},{Connection:'close'});return}
    if(draining||isHeld()||active>=12){json(response,503,busy,{'Retry-After':'3',Connection:'close'});return}
    active++
    // Never free admission on client disconnect while a receipt may still be committed.
    try { await dispatch(request,response) }
    catch { if(!response.headersSent)json(response,503,busy,{'Retry-After':'3',Connection:'close'});else response.destroy() }
    finally { active--;onDispatchSettled() }
  })
  ref.maxConnections=96
  ref.on('upgrade',(_request,socket)=>socket.destroy())
  ref.on('checkContinue',(_request,response)=>json(response,417,{ok:false},{Connection:'close'}))
  return Object.assign(ref,{
    drain(timeoutMs=25000):Promise<boolean>{
      if(drainPromise)return drainPromise
      draining=true
      drainPromise=new Promise<boolean>(resolve=>{
        let socketClosed=false,settled=false
        const complete=(success:boolean)=>{
          if(settled)return
          settled=true;clearTimeout(timeout);resolve(success)
        }
        const timeout=setTimeout(()=>complete(false),timeoutMs)
        // Socket closure alone is not proof: an abandoned request can still
        // be committing or verifying its receipt inside the original actor.
        const check=()=>{if(socketClosed&&active===0)complete(true)}
        onDispatchSettled=check
        ref.close(error=>{if(error){complete(false);return}socketClosed=true;check()})
        ref.closeIdleConnections()
      })
      return drainPromise
    }
  })
}
