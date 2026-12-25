// Configure the sole Prisma pool before importing server.ts or Prisma.
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { boundedPacketDatabaseUrl } from '../lib/redemption-packet-http'
async function main(){
  const port=Number(process.env.PACKET_HTTP_PORT??'3012')
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid packet port')
  if(!process.env.JWT_SECRET||process.env.JWT_SECRET==='dev-secret-change-before-production')throw Error('Explicit signing configuration required')
  const raw=process.env.DATABASE_URL??''
  const db=new URL(raw)
  const qa=process.env.PACKET_HTTP_QA==='1'&&db.protocol==='mysql:'&&db.hostname==='127.0.0.1'&&Number(db.port)>1024&&db.pathname==='/ecfc_packet_runtime_qa'
  const release=(qa?(process.env.DEPLOY_SHA??''):readFileSync('.deployed-sha','utf8')).trim()
  if(!/^[0-9a-f]{40}$/.test(release))throw Error('Verified deployment release required')
  if(!qa){
    // Follow the same reviewed Web enrollment/support flags on every release.
    const requireFromRelease=createRequire(resolve('ecosystem.config.js'))
    const web=requireFromRelease('./ecosystem.config.js').apps.find((app:{name:string})=>app.name==='easonfansclub')
    for(const key of ['WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1','WEB_MULTI_ACCOUNT_V1'])process.env[key]=web?.env?.[key]??'0'
  }
  if(process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1!=='1'||!['0','1'].includes(process.env.WEB_MULTI_ACCOUNT_V1??''))throw Error('Explicit Web account policy required')
  process.env.DATABASE_URL=boundedPacketDatabaseUrl(raw)
  Object.assign(process.env,{NODE_ENV:'production'})
  process.env.DEPLOY_SHA=release
  process.env.HOST='127.0.0.1'
  process.env.PORT=String(port)
  process.env.REDEMPTION_PACKET_HTTP_RUNTIME='1'
  await import('../server')
}
void main().catch(()=>{console.error('[packet-http] bootstrap rejected');process.exitCode=1})
