#!/usr/bin/env node
import { resolve,dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
// Runs from the deployed current release. dotenv does not overwrite host environment.
const release=resolve(dirname(fileURLToPath(import.meta.url)),'..')
dotenv.config({path:resolve(release,'.env'),quiet:true})
const secret=process.env.DAILY_JOB_SECRET?.trim()
if(!secret){console.error('FRAME_MARKET_JOBS=SECRET_NOT_CONFIGURED');process.exitCode=1}else{
 const base=new URL(process.env.FRAME_MARKET_JOB_BASE_URL||`http://127.0.0.1:${process.env.PORT||3000}`)
 if(base.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(base.hostname)||base.username||base.password)throw Error('FRAME_JOB_REQUIRES_LOOPBACK')
 for(const job of ['frame-creator-revenue','frame-studio-maintenance','official-avatar-frames']){
  try{const response=await fetch(new URL('/api/internal/daily-jobs/'+job,base),{method:'POST',headers:{'x-daily-job-secret':secret,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(180000)});if(!response.ok)throw Error('HTTP_'+response.status);console.log(`${new Date().toISOString()} ${job}=PASS`)}catch{console.error(`${new Date().toISOString()} ${job}=RETRY_REQUIRED`);process.exitCode=1}
 }
}
